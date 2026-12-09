import { handleFactor } from "@/src/lib/server/mfa";
import { body, handle, privateJson, sameOrigin } from "@/src/lib/server/http";

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    return privateJson(await handleFactor(await body(request)));
  });
}
