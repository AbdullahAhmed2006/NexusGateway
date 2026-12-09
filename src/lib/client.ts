export class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function checkResponse(response: Response) {
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new RequestError(response.status, data.error || "The request could not be completed.");
  }
}

export async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...options });
  await checkResponse(response);
  return response.json();
}

export function json(method: string, data: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) };
}

export function errorMessage(error: unknown, fallback = "The request could not be completed.") {
  if (error instanceof RequestError) return error.message;
  return fallback;
}

export function dateLabel(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}
