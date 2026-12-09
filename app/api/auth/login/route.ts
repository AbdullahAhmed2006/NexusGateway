import { signIn } from "@/src/lib/server/identity";
import { body, handle, privateJson, sameOrigin } from "@/src/lib/server/http";

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const level = await signIn(await body(request), request);
    return privateJson({ level });
  });
}
