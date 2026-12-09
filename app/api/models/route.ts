import { handle, privateJson } from "@/src/lib/server/http";
import { getModelRegistry } from "@/src/lib/server/providers";
import { registryVersion } from "@/src/lib/server/routing";
import { requireSession } from "@/src/lib/server/session";

export const dynamic = "force-dynamic";

export function GET() {
  return handle(async () => {
    await requireSession();
    return privateJson({ version: registryVersion, models: getModelRegistry() });
  });
}
