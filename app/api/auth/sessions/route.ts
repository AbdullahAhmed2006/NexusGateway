import { database } from "@/src/lib/server/db";
import { body, handle, HttpError, privateJson, sameOrigin, uuid } from "@/src/lib/server/http";
import { clearSessionCookie, requireRecent, requireSession } from "@/src/lib/server/session";

export const dynamic = "force-dynamic";

export function GET() {
  return handle(async () => {
    const session = await requireSession();
    const db = await database();
    const devices = await db.query(`
      SELECT id, device, created_at, last_seen, id = $2 AS current
      FROM nexus.sessions WHERE owner_id = $1 AND level = 'full' AND revoked_at IS NULL AND expires_at > now()
      ORDER BY (id = $2) DESC, last_seen DESC
    `, [session.owner_id, session.id]);
    return privateJson({ devices });
  });
}

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const session = await requireSession();
    const input = await body(request);
    const db = await database();
    if (input.action === "all") {
      requireRecent(session);
      await db.query("UPDATE nexus.sessions SET revoked_at = now() WHERE owner_id = $1 AND revoked_at IS NULL", [session.owner_id]);
      await clearSessionCookie();
      return privateJson({ signedOut: true });
    }
    if (!uuid(input.id)) throw new HttpError(400, "Choose a session to sign out.");
    const [revoked] = await db.query(`
      UPDATE nexus.sessions SET revoked_at = now()
      WHERE id = $1 AND owner_id = $2 AND revoked_at IS NULL AND expires_at > now()
      RETURNING id
    `, [input.id, session.owner_id]);
    if (!revoked) throw new HttpError(404, "This session is no longer active.");
    if (input.id === session.id) await clearSessionCookie();
    return privateJson({ signedOut: input.id === session.id });
  });
}
