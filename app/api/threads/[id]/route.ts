import { forOwner } from "@/src/lib/server/db";
import { readHistory, writeHistory } from "@/src/lib/server/history-cache";
import { body, handle, HttpError, privateJson, sameOrigin, text, uuid } from "@/src/lib/server/http";
import { requireSession } from "@/src/lib/server/session";
import type { Thread, Turn } from "@/src/lib/types";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
type ThreadRevision = Thread & { revision: number };

export function GET(_request: Request, { params }: Context) {
  return handle(async () => {
    const { owner_id: ownerId } = await requireSession();
    const { id } = await params;
    if (!uuid(id)) throw new HttpError(404, "This conversation was not found.");
    const { cacheMs, ...data } = await forOwner(ownerId, async (sql) => {
      const [thread] = await sql.query<ThreadRevision>(`
        SELECT id, title, pinned, archived, updated_at, revision FROM nexus.threads
        WHERE owner_id = $1 AND id = $2 AND NOT archived FOR SHARE
      `, [ownerId, id]);
      if (!thread) throw new HttpError(404, "This conversation was not found.");
      const cacheStart = performance.now();
      const cached = await readHistory(ownerId, thread.id, thread.revision);
      const cacheMs = performance.now() - cacheStart;
      if (cached) return { thread, turns: cached, source: "cache", cacheMs };
      const turns = await sql.query<Turn>(`
        SELECT request_id, prompt, answer, trace, results, created_at FROM nexus.turns
        WHERE owner_id = $1 AND thread_id = $2 ORDER BY seq ASC
      `, [ownerId, thread.id]);
      await writeHistory(ownerId, thread.id, thread.revision, turns);
      return { thread, turns, source: "postgres", cacheMs };
    });
    return privateJson(data, {
      headers: { "Server-Timing": `history-cache;dur=${cacheMs.toFixed(2)}` },
    });
  });
}

export function PATCH(request: Request, { params }: Context) {
  return handle(async () => {
    sameOrigin(request);
    const { owner_id: ownerId } = await requireSession();
    const { id } = await params;
    if (!uuid(id)) throw new HttpError(404, "This conversation was not found.");
    const input = await body(request);
    const title = text(input.title, 100);
    if (input.title !== undefined && !title) throw new HttpError(400, "Enter a title.");
    const pinned = typeof input.pinned === "boolean" ? input.pinned : null;
    const archived = typeof input.archived === "boolean" ? input.archived : null;
    const [thread] = await forOwner(ownerId, (sql) => sql.query<Thread>(`
      UPDATE nexus.threads SET
        title = coalesce($3::text, title), pinned = coalesce($4::boolean, pinned),
        archived = coalesce($5::boolean, archived), updated_at = now()
      WHERE owner_id = $1 AND id = $2 RETURNING id, title, pinned, archived, updated_at
    `, [ownerId, id, title || null, pinned, archived]));
    if (!thread) throw new HttpError(404, "This conversation was not found.");
    return privateJson({ thread });
  });
}
