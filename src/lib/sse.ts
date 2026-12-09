import { checkResponse } from "./client";

export async function receiveEvents(response: Response, onEvent: (type: string, value: unknown) => void) {
  await checkResponse(response);
  if (!response.headers.get("content-type")?.startsWith("text/event-stream") || !response.body) {
    throw new Error("The response stream could not start.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let sequence = 0;
  let complete = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let separator = buffer.indexOf("\n\n");
      while (separator >= 0) {
        const frame = buffer.slice(0, separator);
        buffer = buffer.slice(separator + 2);
        separator = buffer.indexOf("\n\n");
        const lines = frame.split("\n");
        const id = lines.find((line) => line.startsWith("id: "))?.slice(4);
        const type = lines.find((line) => line.startsWith("event: "))?.slice(7);
        const data = lines.filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).join("\n");
        if (!id && !type && !data) continue;
        if (Number(id) !== ++sequence || !type || !data) throw new Error("A stream event was out of order.");
        onEvent(type, JSON.parse(data));
        if (type === "done") complete = true;
      }
      if (done) break;
    }
    if (!complete) throw new Error("The connection closed before the response finished.");
  } finally {
    await reader.cancel().catch(() => null);
  }
}
