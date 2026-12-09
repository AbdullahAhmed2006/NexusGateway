import { randomUUID } from "node:crypto";
import { currentConsents, lockOwner } from "@/src/lib/server/consent";
import { forOwner } from "@/src/lib/server/db";
import { body, handle, HttpError, privateJson, sameOrigin, uuid } from "@/src/lib/server/http";
import { requireSession } from "@/src/lib/server/session";
import type { DocumentRecord } from "@/src/lib/types";

export const dynamic = "force-dynamic";
const maximum = 256 * 1024;

export function GET() {
  return handle(async () => {
    const { owner_id: ownerId } = await requireSession();
    const documents = await forOwner(ownerId, (sql) => sql.query<DocumentRecord>(`
      SELECT id, name, search_index IS NOT NULL AS indexed, created_at
      FROM nexus.documents WHERE owner_id = $1 ORDER BY created_at DESC
    `, [ownerId]));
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
      const [row] = await sql.query<DocumentRecord>(`
        INSERT INTO nexus.documents (id, owner_id, name, content, search_index)
        VALUES ($1, $2, $3, $4, CASE WHEN $5::boolean THEN to_tsvector('simple', $4) END)
        RETURNING id, name, search_index IS NOT NULL AS indexed, created_at
      `, [randomUUID(), ownerId, file.name.slice(0, 200), content, consent.vectorization?.accepted === true]);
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
    const changed = await forOwner(ownerId, async (sql) => {
      await lockOwner(sql, ownerId);
      if (action === "delete") {
        return sql.query("DELETE FROM nexus.documents WHERE owner_id = $1 AND id = $2 RETURNING id", [ownerId, id]);
      }
      const consent = await currentConsents(sql, ownerId);
      if (!consent.vectorization?.accepted) throw new HttpError(403, "Enable document indexing in Privacy first.");
      return sql.query(`
        UPDATE nexus.documents SET search_index = to_tsvector('simple', content)
        WHERE owner_id = $1 AND id = $2 RETURNING id
      `, [ownerId, id]);
    });
    if (!changed.length) throw new HttpError(404, "This document was not found.");
    return privateJson({ updated: true });
  });
}
