import type { Sql } from "./db";
import type { CitationLocation, DocumentChunk, GroundedExcerpt } from "../types";
import {
  cosineSimilarity, localEmbeddingProvider, usableStoredVector,
  type EmbeddingProvider,
} from "./embeddings.ts";

/**
 * VR-02 retrieval index: hybrid BM25 + local vector ranking.
 *
 * Honest scope: this is still NOT all-MiniLM and NOT ChromaDB. The vector
 * half is the local deterministic hashed n-gram TF provider in
 * embeddings.ts (lexical, 384 dimensions, morphological tolerance, no
 * learned semantics — true synonyms are not matched). BM25 and cosine
 * rankings are fused with reciprocal-rank fusion (BM25 weighted higher,
 * it remains the stronger exact-term signal). The EmbeddingProvider seam
 * is the swap path: a hosted all-MiniLM/embedding-API provider with a new
 * id replaces the local one, stored vectors from another space are
 * ignored and recomputed, and chunk IDs/citations keep resolving.
 * See docs/vr02-embeddings.md.
 */
export const chunkTargetWords = 200;
export const chunkOverlapWords = 35;
export const retrievalIndexVersion = "hybrid-bm25-ngram-v2";
/**
 * Minimum cosine for a vector-only hit to enter hybrid results. Set above
 * the hashed-collision noise floor observed on the fixture (~0.10 for
 * unrelated chunks) so weak lexical coincidence is not presented as
 * evidence; BM25 hits are unaffected.
 */
export const vectorScoreFloor = 0.12;
const documentBatchSize = 50;
function batches<T>(items: T[]): T[][] { const result: T[][] = []; for (let i=0;i<items.length;i+=documentBatchSize) result.push(items.slice(i,i+documentBatchSize)); return result; }

const stopWords = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "in", "is",
  "it", "of", "on", "or", "that", "the", "this", "to", "was", "were", "with",
]);

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_-]*/gu) ?? [])
    .filter((term) => term.length > 1 && !stopWords.has(term));
}

type Word = { text: string; offset: number; line: number; section: string | null };

function wordsWithLocation(content: string): Word[] {
  const words: Word[] = [];
  let section: string | null = null;
  let offset = 0;
  const lines = content.split("\n");
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const heading = line.match(/^#{1,6}\s+(.+)$/);
    if (heading) section = heading[1].trim();
    for (const match of line.matchAll(/\S+/g)) {
      words.push({ text: match[0], offset: offset + (match.index ?? 0), line: index + 1, section });
    }
    offset += line.length + 1;
  }
  return words;
}

/**
 * Split a document into 180-220 word chunks (target 200) with 30-40 words of
 * overlap (35). The final chunk may be shorter; a document under the target
 * is a single chunk. Chunk IDs are stable for the same document content:
 * `<documentId>#chunk-<ordinal>-L<startLine>`, and each chunk also carries
 * its section and start/end lines for citation.
 */
export function chunkDocument(documentId: string, content: string): DocumentChunk[] {
  const words = wordsWithLocation(content);
  if (!words.length) return [];
  const step = chunkTargetWords - chunkOverlapWords;
  const chunks: DocumentChunk[] = [];
  for (let start = 0; start < words.length; start += step) {
    const slice = words.slice(start, start + chunkTargetWords);
    const first = slice[0];
    const last = slice[slice.length - 1];
    const ordinal = chunks.length + 1;
    chunks.push({
      chunkId: `${documentId}#chunk-${String(ordinal).padStart(4, "0")}-L${first.line}`,
      documentId,
      ordinal,
      // Section of the chunk midpoint: a chunk that starts on a title line
      // is cited under the section most of its content belongs to.
      section: slice[Math.floor(slice.length / 2)].section,
      startLine: first.line,
      endLine: last.line,
      startOffset: first.offset,
      endOffset: last.offset + last.text.length,
      wordCount: slice.length,
      content: content.slice(first.offset, last.offset + last.text.length),
    });
    if (start + chunkTargetWords >= words.length) break;
  }
  return chunks;
}

export type RankableChunk = DocumentChunk & {
  documentName: string;
  /** Stored vector, trusted only when embeddingModel matches the provider. */
  embedding?: number[] | null;
  embeddingModel?: string | null;
};

export type RankedChunk = RankableChunk & {
  /** Fused hybrid score (or the single-mode score in bm25/vector mode). */
  score: number;
  bm25Score: number;
  vectorScore: number;
};

export type RankMode = "hybrid" | "bm25" | "vector";
export type RankOptions = { mode?: RankMode };

function bm25Scores(query: string, chunks: RankableChunk[]): number[] {
  const terms = [...new Set(tokenize(query))];
  if (!terms.length) return chunks.map(() => 0);
  const tokenized = chunks.map((chunk) => tokenize(`${chunk.section ?? ""} ${chunk.content}`));
  const averageLength = tokenized.reduce((sum, tokens) => sum + tokens.length, 0) / chunks.length || 1;
  const documentFrequency = new Map(terms.map((term) => [
    term,
    tokenized.filter((tokens) => tokens.includes(term)).length,
  ]));
  const phrase = query.trim().toLowerCase();
  const k1 = 1.2;
  const b = 0.75;
  return chunks.map((chunk, index) => {
    const tokens = tokenized[index];
    const frequencies = new Map<string, number>();
    for (const token of tokens) frequencies.set(token, (frequencies.get(token) ?? 0) + 1);
    let score = 0;
    for (const term of terms) {
      const frequency = frequencies.get(term) ?? 0;
      if (!frequency) continue;
      const df = documentFrequency.get(term) ?? 0;
      const idf = Math.log(1 + (chunks.length - df + 0.5) / (df + 0.5));
      score += idf * (frequency * (k1 + 1)) / (frequency + k1 * (1 - b + b * tokens.length / averageLength));
    }
    if (phrase.length > 2 && chunk.content.toLowerCase().includes(phrase)) score += 1.5;
    return score;
  });
}

function rankWithVectors(
  query: string, chunks: RankableChunk[], queryVector: number[],
  chunkVectors: number[][], limit: number, mode: RankMode,
): RankedChunk[] {
  if (!chunks.length) return [];
  const bm25 = bm25Scores(query, chunks);
  const vector = chunkVectors.map((chunkVector) => cosineSimilarity(queryVector, chunkVector));
  // Reciprocal-rank fusion: scale-free, so BM25's unbounded scores and
  // cosine's [-1, 1] range combine without fragile normalisation. BM25
  // carries more weight; the vector ranking breaks ties and rescues
  // morphological variants BM25 cannot see.
  const ranks = (scores: number[], eligible: (score: number) => boolean) => {
    const order = scores
      .map((score, index) => ({ score, index }))
      .filter(({ score }) => eligible(score))
      .sort((left, right) => right.score - left.score
        || chunks[left.index].chunkId.localeCompare(chunks[right.index].chunkId));
    const result = new Map<number, number>();
    order.forEach(({ index }, position) => result.set(index, position + 1));
    return result;
  };
  const bm25Ranks = ranks(bm25, (score) => score > 0);
  const vectorRanks = ranks(vector, (score) => score >= vectorScoreFloor);
  return chunks
    .map((chunk, index) => {
      const fused = (bm25Ranks.has(index) ? 0.65 / (60 + bm25Ranks.get(index)!) : 0)
        + (vectorRanks.has(index) ? 0.35 / (60 + vectorRanks.get(index)!) : 0);
      const score = mode === "bm25" ? bm25[index]
        : mode === "vector" ? vector[index]
        : fused * 1000;
      return {
        ...chunk,
        score: Number(score.toFixed(4)),
        bm25Score: Number(bm25[index].toFixed(4)),
        vectorScore: Number(vector[index].toFixed(4)),
      };
    })
    .filter((chunk) => mode === "bm25" ? chunk.bm25Score > 0
      : mode === "vector" ? chunk.vectorScore >= vectorScoreFloor
      : chunk.bm25Score > 0 || chunk.vectorScore >= vectorScoreFloor)
    .sort((left, right) => right.score - left.score
      || right.bm25Score - left.bm25Score
      || left.chunkId.localeCompare(right.chunkId))
    .slice(0, limit);
}

function chunkText(chunk: RankableChunk): string {
  return `${chunk.section ?? ""} ${chunk.content}`;
}

/**
 * Synchronous hybrid ranking with the local provider. Stored vectors are
 * used only when they belong to the local provider's space; anything else
 * (pre-migration rows, a future hosted model's vectors) is recomputed
 * from chunk text so ranking never mixes vector spaces.
 */
export function rankChunks(
  query: string, chunks: RankableChunk[], limit = 5, options: RankOptions = {},
): RankedChunk[] {
  const mode = options.mode ?? "hybrid";
  if (mode === "bm25") return rankWithVectors(query, chunks, [], chunks.map(() => []), limit, mode);
  const [queryVector] = localEmbeddingProvider.embedSync([query]);
  const missing = chunks
    .map((chunk, index) => usableStoredVector(chunk.embedding, chunk.embeddingModel, localEmbeddingProvider) ? -1 : index)
    .filter((index) => index >= 0);
  const computed = new Map(
    localEmbeddingProvider.embedSync(missing.map((index) => chunkText(chunks[index])))
      .map((vector, position) => [missing[position], vector]),
  );
  const chunkVectors = chunks.map((chunk, index) =>
    usableStoredVector(chunk.embedding, chunk.embeddingModel, localEmbeddingProvider)
      ? chunk.embedding
      : computed.get(index)!);
  return rankWithVectors(query, chunks, queryVector, chunkVectors, limit, mode);
}

/**
 * Hybrid ranking through any EmbeddingProvider — the hosted all-MiniLM /
 * embedding-API swap path. Stored vectors are reused only when their
 * model id and dimensions match the provider; the rest are embedded in
 * one batch call.
 */
export async function rankChunksWithProvider(
  query: string, chunks: RankableChunk[], provider: EmbeddingProvider,
  limit = 5, options: RankOptions = {},
): Promise<RankedChunk[]> {
  const mode = options.mode ?? "hybrid";
  if (mode === "bm25") return rankWithVectors(query, chunks, [], chunks.map(() => []), limit, mode);
  const missing = chunks
    .map((chunk, index) => usableStoredVector(chunk.embedding, chunk.embeddingModel, provider) ? -1 : index)
    .filter((index) => index >= 0);
  const [queryVector, ...embedded] = await provider.embed(
    [query, ...missing.map((index) => chunkText(chunks[index]))],
  );
  const computed = new Map(embedded.map((vector, position) => [missing[position], vector]));
  const chunkVectors = chunks.map((chunk, index) =>
    usableStoredVector(chunk.embedding, chunk.embeddingModel, provider)
      ? chunk.embedding
      : computed.get(index) ?? []);
  return rankWithVectors(query, chunks, queryVector ?? [], chunkVectors, limit, mode);
}

export function groundedExcerpt(chunk: RankedChunk): GroundedExcerpt {
  const location: CitationLocation = {
    section: chunk.section,
    line: chunk.startLine,
    characterOffset: chunk.startOffset,
  };
  return {
    id: chunk.documentId,
    name: chunk.documentName,
    chunkId: chunk.chunkId,
    score: chunk.score,
    excerpt: chunk.content.slice(0, 900),
    location,
  };
}

/**
 * The chunk table arrives in migration
 * 202612280003_document_chunks.sql. Detect it (same pattern as the VR-05
 * lifecycle columns) so code deployed before the migration keeps the
 * previous tsvector behaviour instead of failing hosted document routes.
 */
export async function hasDocumentChunks(sql: Sql): Promise<boolean> {
  const rows = await sql.query<{ present: boolean }>(`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'nexus' AND table_name = 'document_chunks'
    ) AS present
  `);
  return rows[0]?.present === true;
}

/**
 * Embedding columns arrive in migration
 * 202612280005_document_chunk_embeddings.sql. Detect them so code deployed
 * before that migration (or a hosted schema that has not applied it)
 * keeps working: chunks are written without vectors and ranking computes
 * local vectors on the fly from chunk text.
 */
export async function hasChunkEmbeddings(sql: Sql): Promise<boolean> {
  const rows = await sql.query<{ present: boolean }>(`
    SELECT count(*) = 3 AS present
    FROM information_schema.columns
    WHERE table_schema = 'nexus' AND table_name = 'document_chunks'
      AND column_name IN ('embedding', 'embedding_model', 'embedding_dimensions')
  `);
  return rows[0]?.present === true;
}

/** pg returns real[] as number[]; PGlite may return the text form. */
export function parseStoredVector(value: unknown): number[] | null {
  if (Array.isArray(value)) {
    const numbers = value.map(Number);
    return numbers.every(Number.isFinite) ? numbers : null;
  }
  if (typeof value === "string" && value.startsWith("{") && value.endsWith("}")) {
    const inner = value.slice(1, -1).trim();
    if (!inner) return null;
    const numbers = inner.split(",").map(Number);
    return numbers.every(Number.isFinite) ? numbers : null;
  }
  return null;
}

function vectorLiteral(vector: number[]): string {
  return `{${vector.map((value) => Number(value.toFixed(6))).join(",")}}`;
}

export async function replaceDocumentChunks(
  sql: Sql, ownerId: string, documentId: string, content: string,
  provider: EmbeddingProvider = localEmbeddingProvider,
): Promise<number> {
  const chunks = chunkDocument(documentId, content);
  const storeVectors = await hasChunkEmbeddings(sql);
  const vectors = storeVectors
    ? await provider.embed(chunks.map((chunk) => `${chunk.section ?? ""} ${chunk.content}`))
    : [];
  await sql.query(
    "DELETE FROM nexus.document_chunks WHERE owner_id = $1 AND document_id = $2",
    [ownerId, documentId],
  );
  // VR-01: staged/batched chunk writes keep large documents bounded.
  let position = 0;
  for (const batch of batches(chunks)) for (const chunk of batch) {
    const base = [
      ownerId, documentId, chunk.chunkId, chunk.ordinal, chunk.section,
      chunk.startLine, chunk.endLine, chunk.startOffset, chunk.endOffset,
      chunk.wordCount, chunk.content, retrievalIndexVersion,
    ];
    if (storeVectors) {
      await sql.query(`
        INSERT INTO nexus.document_chunks
          (owner_id, document_id, chunk_id, ordinal, section, start_line, end_line,
           start_offset, end_offset, word_count, content, index_version,
           embedding, embedding_model, embedding_dimensions)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::real[], $14, $15)
      `, [...base, vectorLiteral(vectors[position] ?? []), provider.id, provider.dimensions]);
    } else {
      await sql.query(`
        INSERT INTO nexus.document_chunks
          (owner_id, document_id, chunk_id, ordinal, section, start_line, end_line,
           start_offset, end_offset, word_count, content, index_version)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      `, base);
    }
    position++;
  }
  return chunks.length;
}

export async function deleteDocumentChunks(sql: Sql, ownerId: string, documentId?: string): Promise<void> {
  if (documentId) {
    await sql.query(
      "DELETE FROM nexus.document_chunks WHERE owner_id = $1 AND document_id = $2",
      [ownerId, documentId],
    );
  } else {
    await sql.query("DELETE FROM nexus.document_chunks WHERE owner_id = $1", [ownerId]);
  }
}

type ChunkRow = {
  chunk_id: string; document_id: string; document_name: string; ordinal: number;
  section: string | null; start_line: number; end_line: number;
  start_offset: number; end_offset: number; word_count: number; content: string;
  embedding?: unknown; embedding_model?: string | null;
};

/**
 * Owner-scoped hybrid retrieval; only active documents when lifecycle
 * exists. All owner chunks are scored in-app (existing scale limit —
 * pgvector/ChromaDB would move cosine into the store). When the embedding
 * columns are absent, vectors are computed on the fly, so hosted schemas
 * that have not applied the migration still get hybrid ranking.
 */
export async function searchDocumentChunks(
  sql: Sql, ownerId: string, query: string, lifecycle: boolean, limit = 5,
  provider: EmbeddingProvider = localEmbeddingProvider,
): Promise<GroundedExcerpt[]> {
  const stored = await hasChunkEmbeddings(sql);
  const rows = await sql.query<ChunkRow>(`
    SELECT c.chunk_id, c.document_id, d.name AS document_name, c.ordinal, c.section,
           c.start_line, c.end_line, c.start_offset, c.end_offset, c.word_count, c.content
           ${stored ? ", c.embedding, c.embedding_model" : ""}
    FROM nexus.document_chunks c
    JOIN nexus.documents d ON d.id = c.document_id AND d.owner_id = c.owner_id
    WHERE c.owner_id = $1 ${lifecycle ? "AND d.state = 'active'" : ""}
    ORDER BY c.document_id, c.ordinal
  `, [ownerId]);
  const chunks: RankableChunk[] = rows.map((row) => ({
    chunkId: row.chunk_id,
    documentId: row.document_id,
    documentName: row.document_name,
    ordinal: row.ordinal,
    section: row.section,
    startLine: row.start_line,
    endLine: row.end_line,
    startOffset: row.start_offset,
    endOffset: row.end_offset,
    wordCount: row.word_count,
    content: row.content,
    embedding: parseStoredVector(row.embedding),
    embeddingModel: row.embedding_model ?? null,
  }));
  const ranked = await rankChunksWithProvider(query, chunks, provider, limit);
  return ranked.map(groundedExcerpt);
}
