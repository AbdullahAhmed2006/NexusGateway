import { randomUUID } from "node:crypto";
import { currentConsents, lockOwner } from "@/src/lib/server/consent";
import { forOwner } from "@/src/lib/server/db";
import { deleteDocumentChunks, hasDocumentChunks, replaceDocumentChunks } from "@/src/lib/server/document-index";
import { hasDocumentLifecycle, verifiedCleanupReport } from "@/src/lib/server/documents";
import { body, handle, HttpError, privateJson, sameOrigin, uuid } from "@/src/lib/server/http";
import { requireSession } from "@/src/lib/server/session";
import type { DocumentRecord } from "@/src/lib/types";

export const dynamic = "force-dynamic";
const maximum = 256 * 1024;

const recordColumns = (lifecycle: boolean, chunks = false) => {
  const indexed = chunks
    ? "(search_index IS NOT NULL OR EXISTS (SELECT 1 FROM nexus.document_chunks c WHERE c.owner_id = documents.owner_id AND c.document_id = documents.id)) AS indexed"
    : "search_index IS NOT NULL AS indexed";
  const chunkCount = chunks
    ? ", (SELECT count(*)::int FROM nexus.document_chunks c WHERE c.owner_id = documents.owner_id AND c.document_id = documents.id) AS chunk_count"
    : ", 0 AS chunk_count";
  return lifecycle
    ? `id, name, ${indexed}${chunkCount}, created_at, state, cleanup_report`
    : `id, name, ${indexed}${chunkCount}, created_at, 'active' AS state, NULL AS cleanup_report`;
};

export function GET() {
  return handle(async () => {
    const { owner_id: ownerId } = await requireSession();
    const documents = await forOwner(ownerId, async (sql) => {
      const lifecycle = await hasDocumentLifecycle(sql);
      const chunks = await hasDocumentChunks(sql);
      return sql.query<DocumentRecord>(`
        SELECT ${recordColumns(lifecycle, chunks)}
        FROM nexus.documents WHERE owner_id = $1 ORDER BY created_at DESC
      `, [ownerId]);
    });
    return privateJson({ documents });
  });
}

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const { owner_id: ownerId } = await requireSession();
    if (Number(request.headers.get("content-length")) > maximum + 16_384) {
      throw new HttpError(413, "Choose a text or Markdown file up to 256 KB.");
    }
    const form = await request.formData().catch(() => null);
    const file = form?.get("document");
    if (!(file instanceof File) || !/\.(txt|md)$/i.test(file.name) || file.size < 1 || file.size > maximum) {
      throw new HttpError(400, "Choose a text or Markdown file up to 256 KB.");
    }
    if (form?.get("rights") !== "yes") throw new HttpError(400, "Confirm that you have the right to upload this file.");
    let content: string;
    try {
      content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (!content.trim() || content.includes("\0")) throw new Error("Invalid document");
    } catch {
      throw new HttpError(400, "Upload a non-empty UTF-8 text or Markdown file.");
    }
    const document = await forOwner(ownerId, async (sql) => {
      await lockOwner(sql, ownerId);
      const consent = await currentConsents(sql, ownerId);
      if (!consent.ingestion?.accepted) throw new HttpError(403, "Enable document ingestion in Privacy before uploading.");
      const lifecycle = await hasDocumentLifecycle(sql);
      const chunks = await hasDocumentChunks(sql);
      const documentId = randomUUID();
      const indexing = consent.vectorization?.accepted === true;
      const [row] = await sql.query<DocumentRecord>(`
        INSERT INTO nexus.documents (id, owner_id, name, content, search_index)
        VALUES ($1, $2, $3, $4, CASE WHEN $5::boolean THEN to_tsvector('simple', $4) END)
        RETURNING ${recordColumns(lifecycle, chunks)}
      `, [documentId, ownerId, file.name.slice(0, 200), content, indexing]);
      // VR-02: chunk index is built only with indexing consent; without the
      // migration the tsvector above remains the hosted fallback.
      if (indexing && chunks) {
        row.chunk_count = await replaceDocumentChunks(sql, ownerId, documentId, content);
        row.indexed = true;
      }
      return row;
    });
    return privateJson({ document }, { status: 201 });
  });
}

export function PATCH(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const { owner_id: ownerId } = await requireSession();
    const { id, action } = await body(request);
    if (!uuid(id) || (action !== "index" && action !== "delete")) throw new HttpError(400, "Choose a document and an action.");

    if (action === "index") {
      const changed = await forOwner(ownerId, async (sql) => {
        await lockOwner(sql, ownerId);
        const consent = await currentConsents(sql, ownerId);
        if (!consent.vectorization?.accepted) throw new HttpError(403, "Enable document indexing in Privacy first.");
        const lifecycle = await hasDocumentLifecycle(sql);
        const chunks = await hasDocumentChunks(sql);
        const rows = await sql.query<{ id: string; content: string }>(`
          UPDATE nexus.documents SET search_index = to_tsvector('simple', content)
          WHERE owner_id = $1 AND id = $2 ${lifecycle ? "AND state = 'active'" : ""} RETURNING id, content
        `, [ownerId, id]);
        if (rows.length && chunks) await replaceDocumentChunks(sql, ownerId, id, rows[0].content);
        return rows;
      });
      if (!changed.length) throw new HttpError(404, "This document was not found.");
      return privateJson({ updated: true });
    }

    // VR-05 removal: first commit the deleting flag (and clear the index) so
    // the document is excluded from search/preview immediately, then run the
    // retryable cleanup in a second transaction. If cleanup fails, the row
    // stays in `deleting` and repeating this action retries it.
    const marked = await forOwner(ownerId, async (sql) => {
      await lockOwner(sql, ownerId);
      if (!await hasDocumentLifecycle(sql)) return null;
      const [row] = await sql.query<{ state: string; cleanup_attempts: number; cleanup_report: unknown }>(`
        UPDATE nexus.documents
        SET state = CASE WHEN state = 'deleted' THEN 'deleted' ELSE 'deleting' END,
            deleting_at = coalesce(deleting_at, now()),
            search_index = NULL,
            cleanup_attempts = CASE WHEN state = 'deleted' THEN cleanup_attempts ELSE cleanup_attempts + 1 END
        WHERE owner_id = $1 AND id = $2
        RETURNING state, cleanup_attempts, cleanup_report
      `, [ownerId, id]);
      // VR-05/VR-02: chunks leave the index in the same transaction that
      // flags removal, so no excerpt can be retrieved while deleting.
      if (row && await hasDocumentChunks(sql)) await deleteDocumentChunks(sql, ownerId, id);
      return row ?? false;
    });

    if (marked === null) {
      // Hosted schema has not applied the lifecycle migration yet: keep the
      // previous owner-scoped hard delete rather than breaking removal.
      const changed = await forOwner(ownerId, async (sql) => {
        await lockOwner(sql, ownerId);
        return sql.query("DELETE FROM nexus.documents WHERE owner_id = $1 AND id = $2 RETURNING id", [ownerId, id]);
      });
      if (!changed.length) throw new HttpError(404, "This document was not found.");
      return privateJson({ updated: true, state: "deleted", cleanup: null, lifecycleMigrationPending: true });
    }
    if (!marked) throw new HttpError(404, "This document was not found.");
    if (marked.state === "deleted") {
      return privateJson({ updated: true, state: "deleted", cleanup: marked.cleanup_report });
    }

    const cleanup = verifiedCleanupReport(marked.cleanup_attempts);
    const [cleaned] = await forOwner(ownerId, async (sql) => {
      await lockOwner(sql, ownerId);
      if (await hasDocumentChunks(sql)) await deleteDocumentChunks(sql, ownerId, id);
      return sql.query<{ state: string }>(`
        UPDATE nexus.documents
        SET content = '', search_index = NULL, state = 'deleted', cleanup_report = $3::jsonb
        WHERE owner_id = $1 AND id = $2 AND state = 'deleting'
        RETURNING state
      `, [ownerId, id, JSON.stringify(cleanup)]);
    });
    if (!cleaned) throw new HttpError(409, "Document removal is still in progress. Retry removal to finish cleanup.");
    return privateJson({ updated: true, state: "deleted", cleanup });
  });
}
