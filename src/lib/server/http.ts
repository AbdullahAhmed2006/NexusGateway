import { NextResponse } from "next/server";
import { requestOrigin } from "./settings";

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function privateJson(data: unknown, init?: ResponseInit) {
  const response = NextResponse.json(data, init);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function handle(work: () => Promise<Response>) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof HttpError) return privateJson({ error: error.message }, { status: error.status });
    return privateJson({ error: "Nexus Gateway is temporarily unavailable. Please try again." }, { status: 503 });
  }
}

export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if ((origin && origin !== requestOrigin(request)) || request.headers.get("sec-fetch-site") === "cross-site") {
    throw new HttpError(403, "This request must come from the Nexus Gateway workspace.");
  }
}

export async function body(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    throw new HttpError(415, "Expected a JSON request.");
  }
  const value: unknown = await request.json().catch(() => null);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "Invalid request.");
  return value as Record<string, unknown>;
}

export function text(value: unknown, limit: number) {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

export function uuid(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
}
