import { join } from "node:path";

export const localMode = !process.env.VERCEL && (process.env.NEXUS_MODE === "local"
  || (!process.env.NEXUS_MODE && process.env.NODE_ENV !== "production"));

export function localDataPath(...parts: string[]) {
  return join(/* turbopackIgnore: true */ process.cwd(), ".nexus-local", ...parts);
}

export function appOrigin() {
  const url = new URL(process.env.NEXUS_APP_URL ?? "http://127.0.0.1:3000");
  if (!localMode && (url.protocol !== "https:" || isLoopback(url.hostname)
    || url.username || url.password || url.pathname !== "/" || url.search || url.hash)) {
    throw new Error("Hosted mode requires an HTTPS application origin.");
  }
  if (localMode && !isLoopback(url.hostname)) {
    throw new Error("Local mode requires a loopback application origin.");
  }
  return url.origin;
}

export function isLoopback(hostname: string) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

export function demoRequest(request: Request) {
  if (!localMode) return false;
  const host = request.headers.get("host");
  try {
    const forwarded = request.headers.get("x-forwarded-for")?.split(",") ?? [];
    return isLoopback(new URL(request.url).hostname)
      && (!host || isLoopback(new URL(`http://${host}`).hostname))
      && forwarded.every((ip) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(ip.trim()))
      && !request.headers.has("forwarded");
  } catch {
    return false;
  }
}

export function requestOrigin(request: Request) {
  const url = new URL(request.url);
  if (localMode) {
    const host = request.headers.get("host") ?? url.host;
    const origin = new URL(`${url.protocol}//${host}`);
    if (!isLoopback(origin.hostname)) throw new Error("Local mode requires a loopback URL.");
    return origin.origin;
  }
  return appOrigin();
}
