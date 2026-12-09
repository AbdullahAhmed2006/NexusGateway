import { database, forOwner } from "@/src/lib/server/db";
import { handle, privateJson } from "@/src/lib/server/http";
import { currentSession } from "@/src/lib/server/session";
import { localMode } from "@/src/lib/server/settings";
import type { Profile } from "@/src/lib/types";

export const dynamic = "force-dynamic";

export function GET() {
  return handle(async () => {
    const session = await currentSession();
    const mode = localMode ? "local" : "hosted";
    if (!session) return privateJson({ mode, level: "guest" });
    if (session.level !== "full") return privateJson({ mode, level: session.level, email: session.email });
    const [profile] = await forOwner(session.owner_id, (sql) => sql.query<Profile>(`
      SELECT display_name AS name, bio, avatar IS NOT NULL AS has_avatar, updated_at
      FROM nexus.profiles WHERE owner_id = $1
    `, [session.owner_id]));
    const [result] = await (await database()).query<{ total: number }>(
      "SELECT count(*)::int AS total FROM nexus.recovery_codes WHERE owner_id = $1", [session.owner_id],
    );
    return privateJson({
      mode, level: "full", email: session.email, ownerId: session.owner_id, profile,
      authenticator: Boolean(session.totp_secret), recoveryCodesRemaining: result.total,
    });
  });
}
