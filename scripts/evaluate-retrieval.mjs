import { readFile } from "node:fs/promises";
import { chunkDocument, rankChunks } from "../src/lib/server/document-index.ts";

// VR-02 Recall@5 report for the interim BM25 chunk index over a synthetic
// labelled fixture (tests/fixtures/retrieval-eval.json). This measures the
// local lexical ranker only; no embedding/ChromaDB quality is claimed.
const fixture = JSON.parse(
  await readFile(new URL("../tests/fixtures/retrieval-eval.json", import.meta.url), "utf8"),
);
const chunks = fixture.documents.flatMap((document) =>
  chunkDocument(document.id, document.content)
    .map((chunk) => ({ ...chunk, documentName: document.name })));

let recallTotal = 0;
const misses = [];
for (const testCase of fixture.queries) {
  const top = rankChunks(testCase.query, chunks, 5);
  const retrieved = new Set(top.map((chunk) => `${chunk.documentId}|${chunk.section}`));
  const hits = testCase.relevant.filter(
    (item) => retrieved.has(`${item.documentId}|${item.section}`),
  ).length;
  const recall = hits / testCase.relevant.length;
  recallTotal += recall;
  if (recall < 1) {
    misses.push({ query: testCase.query, recall, top: top.map((chunk) => chunk.chunkId) });
  }
}
const meanRecall = recallTotal / fixture.queries.length;
console.log(
  `VR-02 BM25 chunk retrieval: Recall@5 ${meanRecall.toFixed(3)} `
  + `over ${fixture.queries.length} synthetic queries, ${chunks.length} chunks `
  + `from ${fixture.documents.length} documents`,
);
for (const miss of misses) {
  console.log(`  miss recall=${miss.recall.toFixed(2)} query=${JSON.stringify(miss.query)} top=${miss.top.join(", ")}`);
}
if (meanRecall < 0.8) process.exitCode = 1;
