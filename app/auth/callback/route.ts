import { NextResponse } from "next/server";
import { acceptHostedCallback } from "@/src/lib/server/identity";
import { requestOrigin } from "@/src/lib/server/settings";

export async function GET(request: Request) {
  let result = "oauth-failed";
  try {
    result = await acceptHostedCallback(request);
  } catch {
    // Use a neutral callback error and never forward provider parameters.
  }
  const destination = new URL("/", requestOrigin(request));
  if (result !== "signed-in" && result !== "reset") destination.searchParams.set("auth", result);
  const response = NextResponse.redirect(destination);
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
