import type { Sql } from "./db";
import type { CitationLocation, DocumentChunk, GroundedExcerpt } from "../types";

/**
 * VR-02 interim retrieval index.
 *
 * This is deliberately NOT an embedding index: there is no embedding model,
 * no ChromaDB and no 384-dimensional vector in this slice. Documents are
 * split into overlapping word chunks and ranked locally with BM25 (term
 * frequency saturation + inverse document frequency + length normalisation
 * + an exact-phrase bonus), which is materially better than the previous
 * plain PostgreSQL term match. The chunk table and stable chunk IDs are the
 * migration path: when the team decides where embeddings run (hosted
 * pgvector, ChromaDB service, or an embedding API), vectors attach to these
 * same chunk rows and VR-03/VR-07 citations keep resolving.
 */
export const chunkTargetWords = 200;
export const chunkOverlapWords = 35;
export const retrievalIndexVersion = "bm25-chunks-v1";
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

export type RankedChunk = DocumentChunk & { documentName: string; score: number };

/** BM25 ranking over owner-scoped chunks. Returns only positive scores. */
export function rankChunks(query: string, chunks: Array<DocumentChunk & { documentName: string }>, limit = 5): RankedChunk[] {
  const terms = [...new Set(tokenize(query))];
  if (!terms.length || !chunks.length) return [];
  const tokenized = chunks.map((chunk) => tokenize(`${chunk.section ?? ""} ${chunk.content}`));
  const averageLength = tokenized.reduce((sum, tokens) => sum + tokens.length, 0) / chunks.length || 1;
  const documentFrequency = new Map(terms.map((term) => [
    term,
    tokenized.filter((tokens) => tokens.includes(term)).length,
  ]));
  const phrase = query.trim().toLowerCase();
  const k1 = 1.2;
  const b = 0.75;
  return chunks
    .map((chunk, index) => {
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
      return { ...chunk, score: Number(score.toFixed(4)) };
    })
    .filter((chunk) => chunk.score > 0)
    .sort((left, right) => right.score - left.score || left.chunkId.localeCompare(right.chunkId))
    .slice(0, limit);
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

export async function replaceDocumentChunks(
  sql: Sql, ownerId: string, documentId: string, content: string,
): Promise<number> {
  const chunks = chunkDocument(documentId, content);
  await sql.query(
    "DELETE FROM nexus.document_chunks WHERE owner_id = $1 AND document_id = $2",
    [ownerId, documentId],
  );
  // VR-01: staged/batched chunk writes keep large documents bounded.
  for (const batch of batches(chunks)) for (const chunk of batch) {
    await sql.query(`
      INSERT INTO nexus.document_chunks
        (owner_id, document_id, chunk_id, ordinal, section, start_line, end_line,
         start_offset, end_offset, word_count, content, index_version)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
    `, [
      ownerId, documentId, chunk.chunkId, chunk.ordinal, chunk.section,
      chunk.startLine, chunk.endLine, chunk.startOffset, chunk.endOffset,
      chunk.wordCount, chunk.content, retrievalIndexVersion,
    ]);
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
};

/** Owner-scoped chunk retrieval; only active documents when lifecycle exists. */
export async function searchDocumentChunks(
  sql: Sql, ownerId: string, query: string, lifecycle: boolean, limit = 5,
): Promise<GroundedExcerpt[]> {
  const rows = await sql.query<ChunkRow>(`
    SELECT c.chunk_id, c.document_id, d.name AS document_name, c.ordinal, c.section,
           c.start_line, c.end_line, c.start_offset, c.end_offset, c.word_count, c.content
    FROM nexus.document_chunks c
    JOIN nexus.documents d ON d.id = c.document_id AND d.owner_id = c.owner_id
    WHERE c.owner_id = $1 ${lifecycle ? "AND d.state = 'active'" : ""}
    ORDER BY c.document_id, c.ordinal
  `, [ownerId]);
  const chunks = rows.map((row) => ({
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
  }));
  return rankChunks(query, chunks, limit).map(groundedExcerpt);
}
