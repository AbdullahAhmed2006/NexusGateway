import { createServerSupabaseClient } from "@/src/lib/supabase/server";
import { database } from "@/src/lib/server/db";
import { handle, privateJson, sameOrigin } from "@/src/lib/server/http";
import { clearSessionCookie, currentSession } from "@/src/lib/server/session";
import { localMode } from "@/src/lib/server/settings";

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const session = await currentSession();
    if (session) {
      const db = await database();
      await db.query("UPDATE nexus.sessions SET revoked_at = now() WHERE id = $1", [session.id]);
    }
    await clearSessionCookie();
    if (!localMode) {
      await createServerSupabaseClient().then((supabase) => supabase.auth.signOut({ scope: "local" })).catch(() => null);
    }
    return privateJson({ signedOut: true });
  });
}
