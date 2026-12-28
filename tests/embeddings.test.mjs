import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  cosineSimilarity, localEmbed, localEmbeddingDimensions,
  localEmbeddingProvider, stem, usableStoredVector,
} from "../src/lib/server/embeddings.ts";
import {
  chunkDocument, parseStoredVector, rankChunks, rankChunksWithProvider,
  replaceDocumentChunks, searchDocumentChunks,
} from "../src/lib/server/document-index.ts";

test("VR-02 local vector is deterministic, 384-dimensional and normalised", () => {
  const first = localEmbed("zirconium budget allocation invoice");
  const second = localEmbed("zirconium budget allocation invoice");
  assert.deepEqual(first, second);
  assert.equal(first.length, 384);
  assert.equal(localEmbeddingDimensions, 384);
  const norm = Math.sqrt(first.reduce((sum, value) => sum + value * value, 0));
  assert.ok(Math.abs(norm - 1) < 1e-9, `norm ${norm}`);
  assert.equal(localEmbeddingProvider.id, "hashed-ngram-tf-v1");
  assert.match(localEmbeddingProvider.model, /not MiniLM/);
});

test("VR-02 stemming folds morphological variants for the vector half", () => {
  assert.equal(stem("deploying"), stem("deployment"));
  assert.equal(stem("invoicing"), stem("invoice"));
  assert.equal(stem("deadlines"), stem("deadline"));
  const variant = cosineSimilarity(
    localEmbed("rolling back hosted containers after releases"),
    localEmbed("container hosting release rollback monitoring"),
  );
  const unrelated = cosineSimilarity(
    localEmbed("rolling back hosted containers after releases"),
    localEmbed("vacation holiday approval manager balance"),
  );
  assert.ok(variant > unrelated, `${variant} vs ${unrelated}`);
  assert.ok(variant >= 0.12, `variant cosine ${variant}`);
});

test("VR-02 hybrid rescues paraphrases BM25 cannot see", async () => {
  const fixture = JSON.parse(
    await readFile(new URL("./fixtures/retrieval-eval.json", import.meta.url), "utf8"),
  );
  const chunks = fixture.documents.flatMap((document) =>
    chunkDocument(document.id, document.content)
      .map((chunk) => ({ ...chunk, documentName: document.name })));
  const recall = (queries, mode) => queries.reduce((total, testCase) => {
    const retrieved = new Set(
      rankChunks(testCase.query, chunks, 5, { mode })
        .map((chunk) => `${chunk.documentId}|${chunk.section}`),
    );
    return total + testCase.relevant.filter(
      (item) => retrieved.has(`${item.documentId}|${item.section}`),
    ).length / testCase.relevant.length;
  }, 0) / queries.length;
  assert.ok(recall(fixture.queries, "hybrid") >= 0.8);
  const bm25 = recall(fixture.paraphraseQueries, "bm25");
  const hybrid = recall(fixture.paraphraseQueries, "hybrid");
  assert.ok(hybrid > bm25, `hybrid ${hybrid} should beat bm25 ${bm25} on paraphrases`);
  // Honest limit: the lexical vector cannot match true synonyms, and the
  // floor keeps it from inventing evidence for them.
  assert.deepEqual(rankChunks("time off requests", chunks, 5), []);
});

test("VR-02 stored vectors are trusted only in their own provider space", async () => {
  const chunks = chunkDocument("doc-1", "# Guide\n\n## Budget\nzirconium budget invoice ledger")
    .map((chunk) => ({ ...chunk, documentName: "guide.md" }));
  const [vector] = localEmbeddingProvider.embedSync(["Budget zirconium budget invoice ledger"]);
  assert.equal(usableStoredVector(vector, localEmbeddingProvider.id, localEmbeddingProvider), true);
  assert.equal(usableStoredVector(vector, "all-minilm-l6-v2@hosted", localEmbeddingProvider), false);
  assert.equal(usableStoredVector(vector.slice(0, 10), localEmbeddingProvider.id, localEmbeddingProvider), false);
  assert.equal(usableStoredVector(null, null, localEmbeddingProvider), false);
  // A foreign-space stored vector is ignored and recomputed, not mixed in.
  const poisoned = chunks.map((chunk) => ({
    ...chunk, embedding: new Array(384).fill(0), embeddingModel: "all-minilm-l6-v2@hosted",
  }));
  const ranked = rankChunks("zirconium invoice", poisoned, 5);
  assert.equal(ranked[0].documentId, "doc-1");
  assert.ok(ranked[0].vectorScore > 0);
  // The provider seam accepts a hosted-style async provider unchanged.
  const hosted = {
    id: "fake-hosted", model: "Fake hosted", dimensions: 384,
    embed: async (texts) => texts.map((text) => localEmbed(text)),
  };
  const viaProvider = await rankChunksWithProvider("zirconium invoice", chunks, hosted, 5);
  assert.equal(viaProvider[0].documentId, "doc-1");
});

test("VR-02 stored vector parsing accepts pg and PGlite shapes", () => {
  assert.deepEqual(parseStoredVector([0.1, -0.2]), [0.1, -0.2]);
  assert.deepEqual(parseStoredVector("{0.1,-0.2}"), [0.1, -0.2]);
  assert.equal(parseStoredVector(null), null);
  assert.equal(parseStoredVector("{}"), null);
  assert.equal(parseStoredVector("not-a-vector"), null);
  assert.equal(parseStoredVector([Number.NaN]), null);
});

test("VR-02 chunk writes store vectors only when the migration exists", async () => {
  const run = async (present) => {
    const inserts = [];
    const sql = {
      query: async (text, params) => {
        if (text.includes("information_schema.columns")) return [{ present }];
        if (text.includes("INSERT INTO nexus.document_chunks")) inserts.push({ text, params });
        return [];
      },
    };
    const count = await replaceDocumentChunks(
      sql, "owner-1", "doc-1", "# Guide\n\n## Budget\nzirconium budget invoice ledger",
    );
    return { count, inserts };
  };
  const withVectors = await run(true);
  assert.equal(withVectors.count, 1);
  assert.match(withVectors.inserts[0].text, /embedding, embedding_model, embedding_dimensions/);
  assert.equal(withVectors.inserts[0].params.at(-2), "hashed-ngram-tf-v1");
  assert.equal(withVectors.inserts[0].params.at(-1), 384);
  assert.match(withVectors.inserts[0].params.at(-3), /^\{[-0-9.,]+\}$/);
  // Hosted fallback: pre-migration schema writes the original columns and
  // ranking computes vectors on the fly instead of failing.
  const withoutVectors = await run(false);
  assert.equal(withoutVectors.count, 1);
  assert.doesNotMatch(withoutVectors.inserts[0].text, /embedding/);
  assert.equal(withoutVectors.inserts[0].params.length, 12);
});

test("VR-02 search ranks hybrid with or without stored vectors", async () => {
  const row = {
    chunk_id: "doc-1#chunk-0001-L1", document_id: "doc-1", document_name: "guide.md",
    ordinal: 1, section: "Deployment", start_line: 1, end_line: 4,
    start_offset: 0, end_offset: 60, word_count: 8,
    content: "container hosting release rollback monitoring",
  };
  const run = async (present, extra) => {
    const sql = {
      query: async (text) => {
        if (text.includes("information_schema.columns")) return [{ present }];
        return [{ ...row, ...extra }];
      },
    };
    return searchDocumentChunks(sql, "owner-1", "rolling back hosted containers", false, 5);
  };
  // Paraphrase with no exact BM25 term match still retrieves via vector.
  const onTheFly = await run(false, {});
  assert.equal(onTheFly[0]?.chunkId, row.chunk_id);
  const [stored] = localEmbeddingProvider.embedSync([`Deployment ${row.content}`]);
  const fromStore = await run(true, { embedding: stored, embedding_model: "hashed-ngram-tf-v1" });
  assert.equal(fromStore[0]?.chunkId, row.chunk_id);
});
