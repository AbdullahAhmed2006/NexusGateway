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

test("VR-01 extracts CID hex text via ToUnicode CMap across multiple compressed streams", async () => {
  const { deflateSync } = await import("node:zlib");
  // Glyph codes 0001.. map to "NLP Assignment" via bfchar + bfrange.
  const cmap = "/CIDInit /ProcSet findresource begin 12 dict begin begincmap 1 begincodespacerange <0000> <FFFF> endcodespacerange 3 beginbfchar <0001> <004E> <0002> <004C> <0003> <0050> endbfchar 1 beginbfrange <0010> <0019> <0061> endbfrange endcmap end end";
  const page1 = "BT /F1 12 Tf <000100020003> Tj T* [(<0010>)] TJ ET";
  const page2 = "BT /F1 12 Tf [<0001> -300 <0002>] TJ ( plain) Tj ET";
  const streamObj = (num, dict, body) => {
    const c = deflateSync(Buffer.from(body, "latin1"));
    return Buffer.concat([Buffer.from(`\n${num} 0 obj << ${dict} /Length ${c.length} /Filter /FlateDecode >> stream\n`, "latin1"), c, Buffer.from("\nendstream endobj", "latin1")]);
  };
  const pdf = Buffer.concat([
    Buffer.from("%PDF-1.7\n", "latin1"),
    streamObj(1, "", page1),
    streamObj(2, "", page2),
    Buffer.from("\n3 0 obj << /Type /Font /Subtype /Type0 /BaseFont /ABCDEE+Calibri /ToUnicode 4 0 R >> endobj", "latin1"),
    streamObj(4, "", cmap),
    Buffer.from("\n5 0 obj << /Type /Page /Resources << /Font << /F1 3 0 R >> >> /Contents [1 0 R 2 0 R] >> endobj\n%%EOF", "latin1"),
  ]);
  const text = extractPdfText(new Uint8Array(pdf));
  assert.match(text, /NLP/);
  assert.match(text, /N L/);
  assert.match(text, /plain/);
  const result = await ingestDocumentFile(new File([pdf], "NLP Assignment 2.pdf"));
  assert.equal(result.ok, true);
});

test("VR-01 extracts font/ToUnicode dictionaries hidden in an object stream", async () => {
  const { deflateSync } = await import("node:zlib");
  const cmap = "begincmap 2 beginbfchar <0001> <0048> <0002> <0069> endbfchar endcmap";
  const content = "BT /F9 12 Tf <00010002> Tj ET";
  const comp = (body) => deflateSync(Buffer.from(body, "latin1"));
  const c1 = comp(content), c4 = comp(cmap);
  // ObjStm holds object 3 (font) and object 5 (page resources).
  const embedded = ["<< /Type /Font /Subtype /Type0 /ToUnicode 4 0 R >>", "<< /Type /Page /Resources << /Font << /F9 3 0 R >> >> >>"];
  const header = `3 0 5 ${embedded[0].length + 1} `;
  const objStmBody = header + embedded.join(" ");
  const c6 = comp(objStmBody);
  const pdf = Buffer.concat([
    Buffer.from("%PDF-1.7\n", "latin1"),
    Buffer.from(`1 0 obj << /Length ${c1.length} /Filter /FlateDecode >> stream\n`, "latin1"), c1, Buffer.from("\nendstream endobj\n", "latin1"),
    Buffer.from(`4 0 obj << /Length ${c4.length} /Filter /FlateDecode >> stream\n`, "latin1"), c4, Buffer.from("\nendstream endobj\n", "latin1"),
    Buffer.from(`6 0 obj << /Type /ObjStm /N 2 /First ${header.length} /Length ${c6.length} /Filter /FlateDecode >> stream\n`, "latin1"), c6, Buffer.from("\nendstream endobj\n%%EOF", "latin1"),
  ]);
  assert.match(extractPdfText(new Uint8Array(pdf)), /Hi/);
});
