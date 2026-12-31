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


type CMap = Map<number, string>;

const winAnsiHigh: Record<number,string> = {0x80:"\u20AC",0x82:"\u201A",0x83:"\u0192",0x84:"\u201E",0x85:"\u2026",0x86:"\u2020",0x87:"\u2021",0x88:"\u02C6",0x89:"\u2030",0x8A:"\u0160",0x8B:"\u2039",0x8C:"\u0152",0x8E:"\u017D",0x91:"\u2018",0x92:"\u2019",0x93:"\u201C",0x94:"\u201D",0x95:"\u2022",0x96:"\u2013",0x97:"\u2014",0x98:"\u02DC",0x99:"\u2122",0x9A:"\u0161",0x9B:"\u203A",0x9C:"\u0153",0x9E:"\u017E",0x9F:"\u0178"};

function literalBytes(value: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c !== 0x5c || i + 1 >= value.length) { out.push(c & 0xff); continue; }
    const n = value[++i];
    if (n === "n") out.push(10); else if (n === "r") out.push(13);
    else if (n === "t") out.push(9); else if (n === "b") out.push(8);
    else if (n === "f") out.push(12);
    else if (n === "(" || n === ")" || n === "\\") out.push(n.charCodeAt(0));
    else if (n >= "0" && n <= "7") {
      let oct = n;
      while (oct.length < 3 && i + 1 < value.length && value[i+1] >= "0" && value[i+1] <= "7") oct += value[++i];
      out.push(parseInt(oct, 8) & 0xff);
    } else if (n === "\r") { if (value[i+1] === "\n") i++; }
    else if (n !== "\n") out.push(n.charCodeAt(0) & 0xff);
  }
  return out;
}

function hexBytes(value: string): number[] {
  const clean = value.replace(/[^0-9a-fA-F]/g, "");
  const padded = clean.length % 2 ? clean + "0" : clean;
  const out: number[] = [];
  for (let i = 0; i + 1 < padded.length; i += 2) out.push(parseInt(padded.slice(i, i+2), 16));
  return out;
}

function decodeBytes(bytes: number[], cmap?: CMap): string {
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    let t = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) t += String.fromCharCode((bytes[i] << 8) | bytes[i+1]);
    return t;
  }
  if (cmap && cmap.size) {
    let t = "", i = 0, mapped = 0;
    while (i < bytes.length) {
      const two = i + 1 < bytes.length ? (bytes[i] << 8) | bytes[i+1] : -1;
      if (two >= 0 && cmap.has(two)) { t += cmap.get(two); i += 2; mapped++; }
      else if (cmap.has(bytes[i])) { t += cmap.get(bytes[i]); i++; mapped++; }
      else if (bytes[i] === 0 && i + 1 < bytes.length && bytes[i+1] >= 32 && bytes[i+1] < 127) { t += String.fromCharCode(bytes[i+1]); i += 2; }
      else { const b = bytes[i++]; if (b >= 32 || b === 10 || b === 9) t += winAnsiHigh[b] ?? String.fromCharCode(b); }
    }
    if (mapped) return t;
  }
  // CID text without a CMap often arrives as 00 xx pairs for ASCII glyphs.
  if (bytes.length >= 2 && bytes.length % 2 === 0 && bytes.every((b, i) => i % 2 === 1 || b === 0)) {
    let t = "";
    for (let i = 0; i + 1 < bytes.length; i += 2) { const code = (bytes[i] << 8) | bytes[i+1]; if (code >= 32 && code < 0xd800) t += String.fromCharCode(code); }
    if (t.trim()) return t;
  }
  return bytes.map((b) => winAnsiHigh[b] ?? String.fromCharCode(b)).join("");
}

function parsePdfLiteral(raw: string, start: number): { value: string; end: number } | null {
  let depth = 1, i = start + 1;
  const valueStart = i;
  while (i < raw.length) {
    const char = raw[i];
    if (char === "\\") { i += 2; continue; }
    if (char === "(") depth++;
    else if (char === ")") { depth--; if (depth === 0) return { value: raw.slice(valueStart, i), end: i + 1 }; }
    i++;
  }
  return null;
}

function skipWs(raw: string, i: number): number {
  while (i < raw.length && " \n\r\t\f\0".includes(raw[i])) i++;
  return i;
}

interface PdfObject { num: number; dict: string; stream?: string; }

function applyPredictor(data: Uint8Array, dict: string): Uint8Array {
  const predictor = Number(dict.match(/\/Predictor\s+(\d+)/)?.[1] ?? 1);
  if (predictor < 10) return data;
  const columns = Number(dict.match(/\/Columns\s+(\d+)/)?.[1] ?? 1);
  const rowSize = columns + 1, rows = Math.floor(data.length / rowSize);
  const out = new Uint8Array(rows * columns);
  for (let r = 0; r < rows; r++) {
    const filter = data[r * rowSize], row = data.subarray(r * rowSize + 1, (r + 1) * rowSize);
    const prev = r ? out.subarray((r - 1) * columns, r * columns) : new Uint8Array(columns);
    for (let i = 0; i < columns; i++) {
      const left = i ? out[r * columns + i - 1] : 0, up = prev[i], upLeft = i ? prev[i-1] : 0;
      let v = row[i];
      if (filter === 1) v = (v + left) & 0xff;
      else if (filter === 2) v = (v + up) & 0xff;
      else if (filter === 3) v = (v + Math.floor((left + up) / 2)) & 0xff;
      else if (filter === 4) {
        const p = left + up - upLeft, pa = Math.abs(p-left), pb = Math.abs(p-up), pc = Math.abs(p-upLeft);
        v = (v + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft)) & 0xff;
      }
      out[r * columns + i] = v;
    }
  }
  return out;
}

function inflateStream(data: Uint8Array, dict: string): string | null {
  for (let trim = 0; trim <= 2 && trim < data.length; trim++) {
    try { return new TextDecoder("latin1").decode(applyPredictor(inflateSync(data.subarray(0, data.length - trim)), dict)); }
    catch { /* try trimmed / give up */ }
  }
  return null;
}

function parsePdfObjects(bytes: Uint8Array, raw: string): PdfObject[] {
  const objects: PdfObject[] = [];
  const re = /(?:^|[\r\n])(\d+)\s+\d+\s+obj\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const num = Number(m[1]), bodyStart = re.lastIndex;
    const endObj = raw.indexOf("endobj", bodyStart);
    const bodyEnd = endObj < 0 ? raw.length : endObj;
    const streamAt = raw.indexOf("stream", bodyStart);
    let dict = raw.slice(bodyStart, bodyEnd), stream: string | undefined;
    if (streamAt >= 0 && streamAt < bodyEnd && raw.slice(streamAt - 3, streamAt) !== "end") {
      dict = raw.slice(bodyStart, streamAt);
      let dataStart = streamAt + 6;
      if (raw[dataStart] === "\r" && raw[dataStart+1] === "\n") dataStart += 2;
      else if (raw[dataStart] === "\n" || raw[dataStart] === "\r") dataStart += 1;
      const declared = dict.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/);
      let dataEnd = declared ? Math.min(dataStart + Number(declared[1]), bytes.length) : raw.indexOf("endstream", dataStart);
      if (dataEnd < 0) dataEnd = bodyEnd;
      const data = bytes.subarray(dataStart, dataEnd);
      stream = /FlateDecode|\/Fl\b/.test(dict) ? inflateStream(data, dict) ?? undefined : raw.slice(dataStart, dataEnd);
    }
    objects.push({ num, dict, stream });
    if (endObj < 0) break;
    re.lastIndex = Math.max(re.lastIndex, bodyEnd + 6);
  }
  // Expand compressed object streams (common in modern slide/assignment PDFs):
  // font, ToUnicode and resource dictionaries often live only inside /ObjStm.
  for (const obj of [...objects]) {
    if (!obj.stream || !/\/ObjStm\b/.test(obj.dict)) continue;
    const first = Number(obj.dict.match(/\/First\s+(\d+)/)?.[1] ?? 0);
    const header = obj.stream.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i + 1 < header.length; i += 2) {
      const start = first + header[i+1];
      const end = i + 3 < header.length ? first + header[i+3] : obj.stream.length;
      if (Number.isFinite(header[i]) && start >= first && start <= obj.stream.length)
        objects.push({ num: header[i], dict: obj.stream.slice(start, Math.max(start, end)) });
    }
  }
  return objects;
}

function parseToUnicode(stream: string): CMap {
  const cmap: CMap = new Map();
  const decodeDst = (hex: string) => decodeBytes(hexBytes(hex));
  for (const section of stream.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
    for (const m of section[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g))
      cmap.set(parseInt(m[1], 16), decodeDst(m[2]));
  for (const section of stream.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))
    for (const m of section[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/g)) {
      const lo = parseInt(m[1], 16), hi = parseInt(m[2], 16);
      if (hi < lo || hi - lo > 65535) continue;
      if (m[4] !== undefined) {
        [...m[4].matchAll(/<([0-9a-fA-F]+)>/g)].forEach((d, i) => cmap.set(lo + i, decodeDst(d[1])));
      } else if (m[3]) {
        const base = hexBytes(m[3]);
        for (let code = lo; code <= hi; code++) {
          const dst = [...base];
          let carry = code - lo;
          for (let i = dst.length - 1; i >= 0 && carry; i--) { const v = dst[i] + carry; dst[i] = v & 0xff; carry = v >> 8; }
          cmap.set(code, decodeBytes(dst));
        }
      }
    }
  return cmap;
}

function fontCMaps(objects: PdfObject[]): Map<string, CMap> {
  const byNum = new Map(objects.map((o) => [o.num, o]));
  const cmapsByObj = new Map<number, CMap>();
  for (const o of objects) if (o.stream && /beginbf(char|range)/.test(o.stream)) cmapsByObj.set(o.num, parseToUnicode(o.stream));
  const fontToCMap = new Map<number, CMap>();
  for (const o of objects) {
    const ref = o.dict.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/);
    if (ref && cmapsByObj.has(Number(ref[1]))) fontToCMap.set(o.num, cmapsByObj.get(Number(ref[1]))!);
  }
  const byName = new Map<string, CMap>();
  const allText = objects.map((o) => o.dict).join("\n");
  for (const m of allText.matchAll(/\/([A-Za-z0-9_+\-.]+)\s+(\d+)\s+\d+\s+R/g)) {
    const target = byNum.get(Number(m[2]));
    if (target && fontToCMap.has(target.num)) byName.set(m[1], fontToCMap.get(target.num)!);
    else if (target && /\/Type\s*\/Font|\/Subtype\s*\/(Type0|Type1|TrueType|CIDFontType)/.test(target.dict)) {
      const descendant = target.dict.match(/\/DescendantFonts\s*\[\s*(\d+)\s+\d+\s+R/);
      if (descendant && fontToCMap.has(Number(descendant[1]))) byName.set(m[1], fontToCMap.get(Number(descendant[1]))!);
    }
  }
  // Single-font PDFs: apply its CMap even if the resource name was missed.
  if (!byName.size && fontToCMap.size === 1) byName.set("*", [...fontToCMap.values()][0]);
  return byName;
}

function scanPdfText(raw: string, pieces: string[], fonts: Map<string, CMap>): void {
  let i = 0;
  let cmap: CMap | undefined = fonts.get("*");
  const isTextOp = (at: number) => raw.startsWith("Tj", at) || raw[at] === "'" || raw[at] === '"';
  while (i < raw.length) {
    const char = raw[i];
    if (char === "/") {
      const name = raw.slice(i + 1).match(/^[A-Za-z0-9_+\-.]+/)?.[0] ?? "";
      const after = skipWs(raw, i + 1 + name.length);
      const size = raw.slice(after).match(/^-?[\d.]+\s+Tf\b/);
      if (size && fonts.has(name)) cmap = fonts.get(name);
      i += 1 + name.length;
    } else if (char === "(") {
      const literal = parsePdfLiteral(raw, i);
      if (!literal) break;
      const opAt = skipWs(raw, literal.end);
      if (isTextOp(opAt)) { pieces.push(decodeBytes(literalBytes(literal.value), cmap)); if (raw[opAt] !== "T") pieces.push("\n"); }
      i = literal.end;
    } else if (char === "<" && raw[i+1] !== "<") {
      const close = raw.indexOf(">", i + 1);
      if (close < 0) break;
      const opAt = skipWs(raw, close + 1);
      if (isTextOp(opAt)) { pieces.push(decodeBytes(hexBytes(raw.slice(i+1, close)), cmap)); if (raw[opAt] !== "T") pieces.push("\n"); }
      i = close + 1;
    } else if (char === "[") {
      const collected: string[] = [];
      let j = i + 1, closed = false;
      while (j < raw.length) {
        if (raw[j] === "(") {
          const literal = parsePdfLiteral(raw, j);
          if (!literal) { j = raw.length; break; }
          collected.push(decodeBytes(literalBytes(literal.value), cmap)); j = literal.end;
        } else if (raw[j] === "<" && raw[j+1] !== "<") {
          const close = raw.indexOf(">", j + 1);
          if (close < 0) { j = raw.length; break; }
          collected.push(decodeBytes(hexBytes(raw.slice(j+1, close)), cmap)); j = close + 1;
        } else if (raw[j] === "]") { closed = true; j++; break; }
        else if (/[-\d.]/.test(raw[j])) {
          const num = raw.slice(j).match(/^-?\d+(?:\.\d+)?/)?.[0] ?? "";
          if (num && Number(num) <= -200) collected.push(" ");
          j += Math.max(1, num.length);
        } else j++;
      }
      if (!closed) break;
      const opAt = skipWs(raw, j);
      if (raw.startsWith("TJ", opAt)) pieces.push(collected.join(""));
      i = j;
    } else if (char === "T" && (raw.startsWith("T*", i) || /^T[dD]\b/.test(raw.slice(i, i+3)) || /^Tm\b/.test(raw.slice(i, i+3)))) {
      pieces.push("\n"); i += 2;
    } else i++;
  }
}

export function extractPdfText(bytes: Uint8Array): string {
  const raw = new TextDecoder("latin1").decode(bytes);
  if (!raw.startsWith("%PDF-")) throw new Error("Not a PDF file.");
  if (raw.includes("/Encrypt")) throw new Error("Encrypted PDFs are not supported.");
  const objects = parsePdfObjects(bytes, raw);
  const fonts = fontCMaps(objects);
  const pieces: string[] = [];
  for (const obj of objects) {
    if (!obj.stream) continue;
    if (/\/ObjStm\b|\/XRef\b|\/Subtype\s*\/Image\b/.test(obj.dict)) continue;
    if (/beginbf(char|range)|begincmap/.test(obj.stream)) continue;
    scanPdfText(obj.stream, pieces, fonts);
    pieces.push("\n");
  }
  if (!pieces.join("").trim()) scanPdfText(raw, pieces, fonts);
  const content = pieces.join("")
    .replace(/\0/g, "").replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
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
