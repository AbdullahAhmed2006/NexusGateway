import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/src/lib/supabase/server";
import { localMode, requestOrigin } from "@/src/lib/server/settings";

export async function GET(request: Request) {
  const origin = requestOrigin(request);
  const provider = new URL(request.url).searchParams.get("provider");
  if (localMode || (provider !== "google" && provider !== "github")) {
    return NextResponse.redirect(new URL("/?auth=oauth-unavailable", origin));
  }
  try {
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo: new URL("/auth/callback", origin).toString(), skipBrowserRedirect: true },
    });
    if (!error && data.url) return NextResponse.redirect(data.url);
  } catch {
    return NextResponse.redirect(new URL("/?auth=oauth-unavailable", origin));
  }
  return NextResponse.redirect(new URL("/?auth=oauth-failed", origin));
}
