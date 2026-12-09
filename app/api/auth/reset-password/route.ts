import { requestReset, updatePassword } from "@/src/lib/server/identity";
import { body, handle, privateJson, sameOrigin } from "@/src/lib/server/http";
import { clearSessionCookie } from "@/src/lib/server/session";

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const message = await requestReset(await body(request), request);
    return privateJson({ message }, { status: 202 });
  });
}

export function PATCH(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    await updatePassword(await body(request));
    await clearSessionCookie();
    return privateJson({ message: "Password updated. Sign in with your new password." });
  });
}
