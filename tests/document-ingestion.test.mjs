import assert from "node:assert/strict";
import test from "node:test";
import {
  batches,
  extractPdfText,
  ingestDocumentFile,
  maxDocumentBytes,
  validateDocumentFile,
} from "../src/lib/server/document-ingestion.ts";

test("VR-01 accepts large text/source files beyond the old 256 KB limit", async () => {
  const content = "large document line\n".repeat(30000);
  assert.ok(content.length > 256 * 1024);
  const result = await ingestDocumentFile(new File([content], "large.ts"));
  assert.equal(result.ok, true);
  assert.equal(result.kind, "text");
  assert.equal(result.content.length, content.length);
});

test("VR-01 rejects unsupported and oversized files clearly", () => {
  assert.match(validateDocumentFile("archive.zip", 10).error, /Unsupported file type/);
  const oversized = validateDocumentFile("notes.txt", maxDocumentBytes + 1);
  assert.equal(oversized.status, 413);
  assert.match(oversized.error, /5 MB/);
});

test("VR-01 extracts text-based PDF and rejects scanned/encrypted PDF clearly", async () => {
  const pdf = "%PDF-1.4\n1 0 obj <<>> stream\nBT (Nexus Gateway VR-01) Tj [(Large) 10 ( file)] TJ ET\nendstream endobj\n%%EOF";
  assert.match(extractPdfText(new TextEncoder().encode(pdf)), /Nexus Gateway VR-01/);
  const scanned = await ingestDocumentFile(new File(["%PDF-1.4\n%%EOF"], "scan.pdf"));
  assert.equal(scanned.ok, false);
  assert.match(scanned.error, /No extractable text/);
  const encrypted = await ingestDocumentFile(new File(["%PDF-1.4 /Encrypt %%EOF"], "locked.pdf"));
  assert.equal(encrypted.ok, false);
  assert.match(encrypted.error, /Encrypted PDFs/);
});

test("VR-01 chunk writes are batched", () => {
  assert.deepEqual(batches([1,2,3,4,5], 2), [[1,2],[3,4],[5]]);
});

test("VR-01 PDF extraction is linear on adversarial unmatched delimiters", () => {
  // Many unmatched parentheses/brackets used to backtrack the old
  // extraction regexes; the scanner must finish fast with a clear error.
  const adversarial = "%PDF-1.4\n" + "(".repeat(200_000) + "[".repeat(200_000) + "\\".repeat(50_000);
  const started = performance.now();
  assert.throws(
    () => extractPdfText(new TextEncoder().encode(adversarial)),
    /No extractable text/,
  );
  assert.ok(performance.now() - started < 2000, "adversarial PDF scan must stay fast");
  // Well-formed text before adversarial trailing bytes still extracts.
  const mixed = "%PDF-1.4\n(Hello Nexus) Tj\n" + "(".repeat(100_000);
  assert.match(extractPdfText(new TextEncoder().encode(mixed)), /Hello Nexus/);
});

test("VR-01 extracts FlateDecode compressed PDF text incl hex strings", async () => {
  const { deflateSync } = await import("node:zlib");
  const content = "BT (Long Short Term Memory LSTM) Tj <475255204d6f64656c> Tj [(Gate) 10 (d Recurrent)] TJ ET";
  const compressed = deflateSync(Buffer.from(content, "latin1"));
  const head = Buffer.from(`%PDF-1.5\n1 0 obj << /Length ${compressed.length} /Filter /FlateDecode >> stream\n`, "latin1");
  const tail = Buffer.from("\nendstream endobj\n%%EOF", "latin1");
  const pdf = Buffer.concat([head, compressed, tail]);
  const text = extractPdfText(new Uint8Array(pdf));
  assert.match(text, /Long Short Term Memory LSTM/);
  assert.match(text, /GRU Model/);
  assert.match(text, /Gate/);
  const result = await ingestDocumentFile(new File([pdf], "Lecture LSTM GRU.pdf"));
  assert.equal(result.ok, true);
  assert.equal(result.kind, "pdf");
});
