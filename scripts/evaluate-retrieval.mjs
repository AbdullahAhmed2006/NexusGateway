import { readFile } from "node:fs/promises";
import { chunkDocument, rankChunks } from "../src/lib/server/document-index.ts";

// VR-02 Recall@5 report for the hybrid BM25 + local hashed-vector index
// over a synthetic labelled fixture (tests/fixtures/retrieval-eval.json).
// The vector provider is lexical (hashed n-gram TF, 384 dimensions) — NOT
// all-MiniLM/ChromaDB — so paraphrase queries are reported separately and
// true-synonym misses are expected and shown, not hidden.
const fixture = JSON.parse(
  await readFile(new URL("../tests/fixtures/retrieval-eval.json", import.meta.url), "utf8"),
);
const chunks = fixture.documents.flatMap((document) =>
  chunkDocument(document.id, document.content)
    .map((chunk) => ({ ...chunk, documentName: document.name })));

function recallAt5(queries, mode) {
  let total = 0;
  const misses = [];
  for (const testCase of queries) {
    const top = rankChunks(testCase.query, chunks, 5, { mode });
    const retrieved = new Set(top.map((chunk) => `${chunk.documentId}|${chunk.section}`));
    const recall = testCase.relevant.filter(
      (item) => retrieved.has(`${item.documentId}|${item.section}`),
    ).length / testCase.relevant.length;
    total += recall;
    if (recall < 1) {
      misses.push({ query: testCase.query, recall, top: top.map((chunk) => chunk.chunkId) });
    }
  }
  return { mean: total / queries.length, misses };
}

console.log(
  `VR-02 hybrid retrieval: ${chunks.length} chunks from ${fixture.documents.length} documents `
  + `(BM25 + local hashed n-gram vector, lexical — not MiniLM/Chroma)`,
);
const results = {};
for (const [label, queries] of [["queries", fixture.queries], ["paraphrase", fixture.paraphraseQueries ?? []]]) {
  if (!queries.length) continue;
  results[label] = {};
  for (const mode of ["bm25", "vector", "hybrid"]) {
    const { mean, misses } = recallAt5(queries, mode);
    results[label][mode] = mean;
    console.log(`  ${label} ${mode.padEnd(6)} Recall@5 ${mean.toFixed(3)} over ${queries.length} synthetic queries`);
    if (mode === "hybrid") {
      for (const miss of misses) {
        console.log(`    miss recall=${miss.recall.toFixed(2)} query=${JSON.stringify(miss.query)} top=${miss.top.join(", ") || "(none)"}`);
      }
    }
  }
}
// Floors: hybrid must keep the original 0.8 bar on the main set and must
// not regress against BM25-only on paraphrases (the vector half exists to
// rescue morphological variants BM25 cannot see).
if (results.queries.hybrid < 0.8) process.exitCode = 1;
if (results.paraphrase && results.paraphrase.hybrid < results.paraphrase.bm25) process.exitCode = 1;
