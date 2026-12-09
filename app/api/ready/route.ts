import { privateJson } from "@/src/lib/server/http";
import { releaseReady } from "@/src/lib/server/release";
import { localMode } from "@/src/lib/server/settings";

export const dynamic = "force-dynamic";

export async function GET() {
  const ready = await releaseReady();
  return privateJson({ ready, mode: localMode ? "local" : "hosted" }, { status: ready ? 200 : 503 });
}
