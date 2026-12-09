import { validEmail } from "@/src/lib/server/credentials";
import { database } from "@/src/lib/server/db";
import { handle, HttpError, privateJson } from "@/src/lib/server/http";
import { demoRequest } from "@/src/lib/server/settings";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handle(async () => {
    if (!demoRequest(request)) throw new HttpError(404, "This inbox is available in the loopback demo.");
    const email = validEmail(new URL(request.url).searchParams.get("email"));
    const db = await database();
    const mail = await db.query(`
      SELECT id::text, subject, action_url, created_at FROM nexus.demo_mail
      WHERE recipient = $1 AND created_at > now() - interval '1 day' ORDER BY id DESC LIMIT 8
    `, [email]);
    return privateJson({ mail });
  });
}
