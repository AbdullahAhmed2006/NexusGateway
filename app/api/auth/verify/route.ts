import { acceptEmailLink, acceptEmailOtp, resendVerification } from "@/src/lib/server/identity";
import { body, handle, HttpError, privateJson, sameOrigin, text } from "@/src/lib/server/http";

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const input = await body(request);
    if (input.code !== undefined) {
      return privateJson({ result: await acceptEmailOtp(input) });
    }
    if (input.token !== undefined) {
      const result = await acceptEmailLink(text(input.token, 128), text(input.purpose, 32), request);
      if (result === "invalid-link") throw new HttpError(400, "This link is invalid, has expired, or has already been used.");
      return privateJson({ result });
    }
    const message = await resendVerification(input, request);
    return privateJson({ message }, { status: 202 });
  });
}
