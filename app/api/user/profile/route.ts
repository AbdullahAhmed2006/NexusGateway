import { forOwner } from "@/src/lib/server/db";
import { body, handle, HttpError, privateJson, sameOrigin, text } from "@/src/lib/server/http";
import { requireSession } from "@/src/lib/server/session";

export function PATCH(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const session = await requireSession();
    const input = await body(request);
    const name = text(input.name, 80);
    if (!name) throw new HttpError(400, "Enter a display name.");
    const [profile] = await forOwner(session.owner_id, (sql) => sql.query(`
      UPDATE nexus.profiles SET display_name = $2, bio = $3, updated_at = now()
      WHERE owner_id = $1 RETURNING display_name AS name, bio, avatar IS NOT NULL AS has_avatar, updated_at
    `, [session.owner_id, name, text(input.bio, 500)]));
    return privateJson({ profile });
  });
}
