import { forOwner } from "@/src/lib/server/db";
import { hasDocumentChunks } from "@/src/lib/server/document-index";
import { excerptWithLocation, hasDocumentLifecycle } from "@/src/lib/server/documents";
import { handle, HttpError, privateJson, uuid } from "@/src/lib/server/http";
import { requireSession } from "@/src/lib/server/session";
import type { CitationPreview, DocumentState } from "@/src/lib/types";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

/**
 * VR-07 citation source preview. Ownership is rechecked on every request, so
 * a copied preview URL gives another account (or a signed-out visitor) only
 * the same 404 as a document that never existed. Documents in `deleting` or
 * `deleted` state return an explicit unavailable response to their owner.
 */
export function GET(request: Request, { params }: Context) {
  return handle(async () => {
    const { owner_id: ownerId } = await requireSession();
    const { id } = await params;
    if (!uuid(id)) throw new HttpError(404, "This document source is unavailable.");
    const searchParams = new URL(request.url).searchParams;
    const query = searchParams.get("q")?.slice(0, 200) ?? undefined;
    const chunkId = searchParams.get("chunk")?.slice(0, 200) ?? undefined;
    const preview = await forOwner(ownerId, async (sql): Promise<CitationPreview> => {
      const lifecycle = await hasDocumentLifecycle(sql);
      const [document] = await sql.query<{
        id: string; name: string; content: string; created_at: string; state: DocumentState;
      }>(`
        SELECT id, name, content, created_at, ${lifecycle ? "state" : "'active' AS state"}
        FROM nexus.documents WHERE owner_id = $1 AND id = $2
      `, [ownerId, id]);
      if (!document) throw new HttpError(404, "This document source is unavailable.");
      if (document.state !== "active") {
        throw new HttpError(410, "This document source is unavailable because the document was removed.");
      }
      // VR-02/VR-07: a chunk citation resolves to exactly that chunk,
      // rechecked against ownership and active state on every request.
      if (chunkId && await hasDocumentChunks(sql)) {
        const [chunk] = await sql.query<{
          chunk_id: string; section: string | null; start_line: number;
          start_offset: number; content: string;
        }>(`
          SELECT chunk_id, section, start_line, start_offset, content
          FROM nexus.document_chunks
          WHERE owner_id = $1 AND document_id = $2 AND chunk_id = $3
        `, [ownerId, id, chunkId]);
        if (!chunk) throw new HttpError(404, "This document source is unavailable.");
        return {
          id: document.id,
          title: document.name,
          excerpt: chunk.content.slice(0, 900),
          location: { section: chunk.section, line: chunk.start_line, characterOffset: chunk.start_offset },
          chunkId: chunk.chunk_id,
          state: document.state,
          created_at: document.created_at,
        };
      }
      const { excerpt, location } = excerptWithLocation(document.content, query);
      return {
        id: document.id,
        title: document.name,
        excerpt,
        location,
        state: document.state,
        created_at: document.created_at,
      };
    });
    return privateJson({ preview });
  });
}
