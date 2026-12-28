// VR-01 large-file ingestion policy. Keep limits visible and rejections clear.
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
  return value
    .replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\t/g, "\t")
    .replace(/\\([()\\])/g, "$1")
    .replace(/\\([0-7]{1,3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));
}

// Dependency-free PDF text extraction for uncompressed text-showing streams.
// Scanned/encrypted/compressed PDFs are rejected clearly instead of guessed.
export function extractPdfText(bytes: Uint8Array): string {
  const raw = new TextDecoder("latin1").decode(bytes);
  if (!raw.startsWith("%PDF-")) throw new Error("Not a PDF file.");
  if (/\/Encrypt\b/.test(raw)) throw new Error("Encrypted PDFs are not supported.");
  const pieces: string[] = [];
  for (const match of raw.matchAll(/\((?:\\.|[^()\\])*\)\s*(?:Tj|'|")/g)) {
    pieces.push(decodePdfLiteral(match[0].slice(1, match[0].lastIndexOf(")"))));
  }
  for (const array of raw.matchAll(/\[((?:\\.|[^\]])*)\]\s*TJ/g)) {
    for (const match of array[1].matchAll(/\((?:\\.|[^()\\])*\)/g)) {
      pieces.push(decodePdfLiteral(match[0].slice(1, -1)));
    }
  }
  const content = pieces.join("\n").trim();
  if (!content) {
    throw new Error("No extractable text was found in this PDF. Scanned or compressed PDFs are not supported yet.");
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
