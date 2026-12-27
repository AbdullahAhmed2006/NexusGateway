import type { Sql } from "./db";
import type { CitationLocation, DocumentCleanupReport } from "../types";

/**
 * The removal-lifecycle columns arrive in migration
 * 202612280002_document_removal_preview.sql. Detect them so code deployed
 * before the migration keeps working with the previous hard-delete behaviour
 * instead of failing every document query on hosted.
 */
export async function hasDocumentLifecycle(sql: Sql): Promise<boolean> {
  const rows = await sql.query<{ present: boolean }>(`
    SELECT count(*) = 4 AS present
    FROM information_schema.columns
    WHERE table_schema = 'nexus' AND table_name = 'documents'
      AND column_name IN ('state', 'deleting_at', 'cleanup_attempts', 'cleanup_report')
  `);
  return rows[0]?.present === true;
}

export function excerptWithLocation(content: string, needle?: string): { excerpt: string; location: CitationLocation } {
  const exact = needle?.trim() ?? "";
  const term = exact.split(/\s+/)[0] ?? "";
  const lower = content.toLowerCase();
  const exactFound = exact.length > term.length ? lower.indexOf(exact.toLowerCase()) : -1;
  const found = exactFound >= 0 ? exactFound : term ? lower.indexOf(term.toLowerCase()) : -1;
  const offset = found >= 0 ? found : 0;
  const start = Math.max(0, offset - 70);
  const excerpt = content.slice(start, start + 500);
  const before = content.slice(0, offset);
  const line = before.split("\n").length;
  let section: string | null = null;
  for (const match of before.matchAll(/^#{1,6}\s+(.+)$/gm)) section = match[1].trim();
  if (!section) {
    const heading = content.slice(offset).match(/^#{1,6}\s+(.+)$/m);
    section = heading && (heading.index ?? 0) < 500 ? heading[1].trim() : null;
  }
  return { excerpt, location: { section, line, characterOffset: offset } };
}

export function verifiedCleanupReport(attempts: number): DocumentCleanupReport {
  return {
    contentRemoved: true,
    indexRemoved: true,
    // Documents live only in PostgreSQL today; there is no object store or
    // vector store copy to purge yet. When VR-01/VR-02 add those, this report
    // must only verify after those stores confirm removal.
    externalCopies: "none-configured",
    metadataRetained: "tombstone",
    attempts,
    verifiedAt: new Date().toISOString(),
  };
}
