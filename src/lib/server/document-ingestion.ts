// VR-01 large-file ingestion policy. Keep limits visible and rejections clear.
import { inflateSync } from "node:zlib";
export const maxDocumentBytes = 5 * 1024 * 1024;
export const documentBatchSize = 50;
export const supportedDocumentExtensions = [
  "txt", "md", "pdf", "ts", "tsx", "js", "jsx", "mjs", "json", "py", "java",
  "c", "cpp", "h", "cs", "go", "rs", "html", "css", "sql", "yml", "yaml",
] as const;

export type IngestionResult =
  | { ok: true; content: string; kind: "text" | "pdf"; extension: string }
  | { ok: false; status: number; error: string };

export function documentExtension(name: string): string {
  return name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
}

export function validateDocumentFile(name: string, size: number): IngestionResult | null {
  const extension = documentExtension(name);
  if (!supportedDocumentExtensions.includes(extension as never)) {
    return { ok: false, status: 400, error: `Unsupported file type .${extension || "unknown"}. Upload text, Markdown, PDF, or a source-code file up to 5 MB.` };
  }
  if (size < 1) return { ok: false, status: 400, error: "Upload a non-empty document." };
  if (size > maxDocumentBytes) {
    return { ok: false, status: 413, error: "Document is larger than the 5 MB ingestion limit." };
  }
  return null;
}

function decodePdfLiteral(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (char !== "\\" || i + 1 >= value.length) { out += char; continue; }
    const next = value[++i];
    if (next === "n") out += "\n";
    else if (next === "r") out += "\r";
    else if (next === "t") out += "\t";
    else if (next === "(" || next === ")" || next === "\\") out += next;
    else if (next >= "0" && next <= "7") {
      let octal = next;
      while (octal.length < 3 && i + 1 < value.length && value[i + 1] >= "0" && value[i + 1] <= "7") {
        octal += value[++i];
      }
      out += String.fromCharCode(parseInt(octal, 8));
    } else out += next;
  }
  return out;
}

/**
 * Parse a PDF literal string starting at raw[start] === "(".
 * Linear scan with escape and nesting handling; returns null when the
 * literal is unterminated (caller stops scanning, so adversarial input
 * with many unmatched parentheses stays linear, never backtracking).
 */
function parsePdfLiteral(raw: string, start: number): { value: string; end: number } | null {
  let depth = 1;
  let i = start + 1;
  const valueStart = i;
  while (i < raw.length) {
    const char = raw[i];
    if (char === "\\") { i += 2; continue; }
    if (char === "(") depth++;
    else if (char === ")") {
      depth--;
      if (depth === 0) return { value: raw.slice(valueStart, i), end: i + 1 };
    }
    i++;
  }
  return null;
}

function skipPdfWhitespace(raw: string, index: number): number {
  let i = index;
  while (i < raw.length && (raw[i] === " " || raw[i] === "\n" || raw[i] === "\r" || raw[i] === "\t" || raw[i] === "\f" || raw[i] === "\0")) i++;
  return i;
}


function decodePdfHex(value: string): string {
  const clean = value.replace(/\s+/g, "");
  let out = "";
  for (let i = 0; i + 1 < clean.length; i += 2) {
    const code = parseInt(clean.slice(i, i + 2), 16);
    if (!Number.isNaN(code)) out += String.fromCharCode(code);
  }
  // UTF-16BE hex strings (common in slide PDFs) start with FEFF.
  if (out.charCodeAt(0) === 0xfe && out.charCodeAt(1) === 0xff) {
    let text = "";
    for (let i = 2; i + 1 < out.length; i += 2) text += String.fromCharCode((out.charCodeAt(i) << 8) | out.charCodeAt(i + 1));
    return text;
  }
  return out;
}

function pdfContentStreams(bytes: Uint8Array, raw: string): string[] {
  const streams: string[] = [];
  let at = 0;
  while (at < raw.length) {
    const start = raw.indexOf("stream", at);
    if (start < 0) break;
    if (raw.slice(start - 3, start) === "end") { at = start + 6; continue; }
    let dataStart = start + 6;
    if (raw[dataStart] === "\r" && raw[dataStart + 1] === "\n") dataStart += 2;
    else if (raw[dataStart] === "\n" || raw[dataStart] === "\r") dataStart += 1;
    const end = raw.indexOf("endstream", dataStart);
    if (end < 0) break;
    const dict = raw.slice(Math.max(0, start - 1024), start);
    const data = bytes.subarray(dataStart, end);
    if (dict.includes("FlateDecode")) {
      try { streams.push(new TextDecoder("latin1").decode(inflateSync(data))); }
      catch { try { streams.push(new TextDecoder("latin1").decode(inflateSync(data.subarray(0, data.length - 1)))); } catch { /* skip bad stream */ } }
    } else {
      streams.push(raw.slice(dataStart, end));
    }
    at = end + 9;
  }
  return streams;
}

function scanPdfText(raw: string, pieces: string[]): void {
// Dependency-free PDF text extraction for uncompressed text-showing streams.
// Compressed (FlateDecode) streams are inflated; scanned/encrypted PDFs are rejected clearly.
// Extraction is a linear scanner over the uploaded bytes: no regular
// expressions run over untrusted content (ReDoS-safe on adversarial PDFs).
  let i = 0;
  while (i < raw.length) {
    const char = raw[i];
    if (char === "(") {
      const literal = parsePdfLiteral(raw, i);
      if (!literal) break; // unterminated: nothing well-formed can follow
      const operatorAt = skipPdfWhitespace(raw, literal.end);
      const operator = raw.slice(operatorAt, operatorAt + 2);
      if (operator === "Tj" || raw[operatorAt] === "'" || raw[operatorAt] === '"') {
        pieces.push(decodePdfLiteral(literal.value));
      }
      i = literal.end;
    } else if (char === "<" && raw[i + 1] !== "<") {
      const close = raw.indexOf(">", i + 1);
      if (close < 0) break;
      const operatorAt = skipPdfWhitespace(raw, close + 1);
      const operator = raw.slice(operatorAt, operatorAt + 2);
      if (operator === "Tj" || raw[operatorAt] === "'" || raw[operatorAt] === '"') {
        pieces.push(decodePdfHex(raw.slice(i + 1, close)));
      }
      i = close + 1;
    } else if (char === "[") {
      // TJ array: collect literal strings until the closing bracket.
      const collected: string[] = [];
      let j = i + 1;
      let closed = false;
      while (j < raw.length) {
        if (raw[j] === "(") {
          const literal = parsePdfLiteral(raw, j);
          if (!literal) { j = raw.length; break; }
          collected.push(decodePdfLiteral(literal.value));
          j = literal.end;
        } else if (raw[j] === "<" && raw[j + 1] !== "<") {
          const close = raw.indexOf(">", j + 1);
          if (close < 0) { j = raw.length; break; }
          collected.push(decodePdfHex(raw.slice(j + 1, close)));
          j = close + 1;
        } else if (raw[j] === "]") {
          closed = true;
          j++;
          break;
        } else {
          j++;
        }
      }
      if (!closed) break;
      const operatorAt = skipPdfWhitespace(raw, j);
      if (raw.slice(operatorAt, operatorAt + 2) === "TJ") pieces.push(...collected);
      i = j;
    } else {
      i++;
    }
  }
}

export function extractPdfText(bytes: Uint8Array): string {
  const raw = new TextDecoder("latin1").decode(bytes);
  if (!raw.startsWith("%PDF-")) throw new Error("Not a PDF file.");
  if (raw.includes("/Encrypt")) throw new Error("Encrypted PDFs are not supported.");
  const pieces: string[] = [];
  for (const stream of pdfContentStreams(bytes, raw)) scanPdfText(stream, pieces);
  if (!pieces.length) scanPdfText(raw, pieces);
  const content = pieces.join("\n").replace(/[ \t]+/g, " ").trim();
  if (!content) {
    throw new Error("No extractable text was found in this PDF. It may be a scanned/image PDF, which needs OCR and is not supported yet.");
  }
  return content;
}

export async function ingestDocumentFile(file: File): Promise<IngestionResult> {
  const invalid = validateDocumentFile(file.name, file.size);
  if (invalid) return invalid;
  const extension = documentExtension(file.name);
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const content = extension === "pdf"
      ? extractPdfText(bytes)
      : new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (!content.trim() || content.includes("\0")) {
      return { ok: false, status: 400, error: "Upload a non-empty readable document." };
    }
    return { ok: true, content, kind: extension === "pdf" ? "pdf" : "text", extension };
  } catch (cause) {
    return {
      ok: false,
      status: 400,
      error: cause instanceof Error && /PDF/.test(cause.message)
        ? cause.message
        : "Upload a non-empty UTF-8 text, Markdown, source-code, or text-based PDF file.",
    };
  }
}

export function batches<T>(items: T[], size = documentBatchSize): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
}
