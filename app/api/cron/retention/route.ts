import { database } from "@/src/lib/server/db";
import { privateJson } from "@/src/lib/server/http";
import { purgeAllExpiredUsageEvents } from "@/src/lib/server/token-usage";
export const dynamic = "force-dynamic";
// SM-04 scheduler: Vercel Cron (vercel.json) calls daily with CRON_SECRET bearer.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return privateJson({ error: "Unauthorized" }, { status: 401 });
  }
  const deleted = await purgeAllExpiredUsageEvents(await database());
  return privateJson({ ok: true, deleted });
}
