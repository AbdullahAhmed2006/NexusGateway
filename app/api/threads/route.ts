import { randomUUID } from "node:crypto";
import { forOwner } from "@/src/lib/server/db";
import { body, handle, HttpError, privateJson, sameOrigin, text, uuid } from "@/src/lib/server/http";
import { requireSession } from "@/src/lib/server/session";
import type { Thread } from "@/src/lib/types";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handle(async () => {
    const { owner_id: ownerId } = await requireSession();
    const query = text(new URL(request.url).searchParams.get("q"), 100);
    const threads = await forOwner(ownerId, (sql) => sql.query<Thread>(`
      SELECT id, title, pinned, archived, updated_at FROM nexus.threads
      WHERE owner_id = $1 AND NOT archived AND (
        strpos(lower(title), lower($2)) > 0 OR EXISTS (
          SELECT 1 FROM nexus.turns WHERE owner_id = $1 AND thread_id = nexus.threads.id
          AND strpos(lower(prompt), lower($2)) > 0
        )
      )
      ORDER BY pinned DESC, updated_at DESC LIMIT 100
    `, [ownerId, query]));
    return privateJson({ threads });
  });
}

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const { owner_id: ownerId } = await requireSession();
    const input = await body(request);
    const title = text(input.title, 100) || "New conversation";
    const id = uuid(input.id) ? input.id : randomUUID();
    const result = await forOwner(ownerId, async (sql) => {
      const [created] = await sql.query<Thread>(`
        INSERT INTO nexus.threads (id, owner_id, title) VALUES ($1, $2, $3)
        ON CONFLICT (id) DO NOTHING RETURNING id, title, pinned, archived, updated_at
      `, [id, ownerId, title]);
      if (created) return { thread: created, status: 201 };
      const [thread] = await sql.query<Thread>(`
        SELECT id, title, pinned, archived, updated_at FROM nexus.threads
        WHERE id = $1 AND owner_id = $2 AND NOT archived
      `, [id, ownerId]);
      if (!thread) throw new HttpError(404, "This conversation was not found.");
      return { thread, status: 200 };
    });
    return privateJson({ thread: result.thread }, { status: result.status });
  });
}
