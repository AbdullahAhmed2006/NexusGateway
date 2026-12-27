import assert from "node:assert/strict";
import test from "node:test";
import { excerptWithLocation, verifiedCleanupReport } from "../src/lib/server/documents.ts";

const content = "# Project Plan\nIntro line.\n\n## Milestones\nThe zirconium milestone is due Friday.\nFinal line.";

test("VR-07 excerpt location reports section, line and offset", () => {
  const { excerpt, location } = excerptWithLocation(content, "zirconium");
  assert.match(excerpt, /zirconium milestone/);
  assert.equal(location.section, "Milestones");
  assert.equal(location.line, 5);
  assert.equal(content.slice(location.characterOffset, location.characterOffset + 9), "zirconium");
});

test("VR-07 exact excerpt lookup finds the cited passage", () => {
  const { location } = excerptWithLocation(content, "The zirconium milestone is due Friday.");
  assert.equal(location.section, "Milestones");
  assert.equal(location.line, 5);
});

test("VR-07 missing term falls back to the document start", () => {
  const { excerpt, location } = excerptWithLocation(content, "nonexistent");
  assert.match(excerpt, /Project Plan/);
  assert.equal(location.characterOffset, 0);
  assert.equal(location.line, 1);
});

test("VR-05 cleanup report records verified removal honestly", () => {
  const report = verifiedCleanupReport(2);
  assert.equal(report.contentRemoved, true);
  assert.equal(report.indexRemoved, true);
  assert.equal(report.externalCopies, "none-configured");
  assert.equal(report.metadataRetained, "tombstone");
  assert.equal(report.attempts, 2);
  assert.ok(!Number.isNaN(Date.parse(report.verifiedAt)));
});

import { readFile } from "node:fs/promises";
import { chunkDocument, groundedExcerpt, rankChunks } from "../src/lib/server/document-index.ts";

test("VR-02 chunking targets 200 words with 35-word overlap and stable IDs", () => {
  const body = Array.from({ length: 500 }, (_, index) => `word${index}`).join(" ");
  const text = `# Guide\n\n## Alpha\n${body}`;
  const chunks = chunkDocument("doc-1", text);
  assert.deepEqual(chunks.map((chunk) => chunk.wordCount), [200, 200, 174]);
  assert.equal(chunks[0].chunkId, "doc-1#chunk-0001-L1");
  assert.equal(chunks[0].section, "Alpha");
  assert.equal(chunks[0].startLine, 1);
  // Overlap: chunk 2 starts 165 words in, so its first word is word161
  // (the four heading tokens occupy positions 0-3 of chunk 1).
  assert.match(chunks[1].content, /^word161\b/);
  assert.deepEqual(chunkDocument("doc-1", text), chunks);
});

test("VR-02 small documents are a single chunk with section and line", () => {
  const chunks = chunkDocument("doc-2", "# Title\n\n## Notes\nThe quartz deadline is Friday.");
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].section, "Notes");
  assert.equal(chunks[0].startLine, 1);
  assert.ok(chunks[0].wordCount < 200);
});

test("VR-02 BM25 ranking prefers concentrated relevant chunks", () => {
  const filler = Array.from({ length: 190 }, () => "general").join(" ");
  const chunks = [
    ...chunkDocument("doc-a", `# A\n\n## Budget\nzirconium budget zirconium budget invoice ${filler}`)
      .map((chunk) => ({ ...chunk, documentName: "a.md" })),
    ...chunkDocument("doc-b", `# B\n\n## Other\nbudget mentioned once ${filler} ${filler}`)
      .map((chunk) => ({ ...chunk, documentName: "b.md" })),
  ];
  const ranked = rankChunks("zirconium budget invoice", chunks, 5);
  assert.equal(ranked[0].documentId, "doc-a");
  assert.ok(ranked[0].score > (ranked[1]?.score ?? 0));
  const excerpt = groundedExcerpt(ranked[0]);
  assert.equal(excerpt.chunkId, ranked[0].chunkId);
  assert.equal(excerpt.location.section, "Budget");
  assert.match(excerpt.excerpt, /zirconium/);
});

test("VR-02 Recall@5 on the synthetic fixture meets the 0.8 floor", async () => {
  const fixture = JSON.parse(
    await readFile(new URL("./fixtures/retrieval-eval.json", import.meta.url), "utf8"),
  );
  const chunks = fixture.documents.flatMap((document) =>
    chunkDocument(document.id, document.content)
      .map((chunk) => ({ ...chunk, documentName: document.name })));
  let total = 0;
  for (const testCase of fixture.queries) {
    const retrieved = new Set(
      rankChunks(testCase.query, chunks, 5).map((chunk) => `${chunk.documentId}|${chunk.section}`),
    );
    total += testCase.relevant.filter(
      (item) => retrieved.has(`${item.documentId}|${item.section}`),
    ).length / testCase.relevant.length;
  }
  const recall = total / fixture.queries.length;
  assert.ok(recall >= 0.8, `Recall@5 ${recall}`);
});
