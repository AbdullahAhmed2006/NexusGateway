import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const token = process.env.NEXUS_OLLAMA_TOKEN;
if (!/^[A-Za-z0-9_-]{43,128}$/.test(token ?? "")) {
  throw new Error("Set NEXUS_OLLAMA_TOKEN to a base64url secret of at least 32 bytes.");
}

const model = "gemma4:e4b";
const digest = (value) => createHash("sha256").update(value).digest();
const expected = digest(`Bearer ${token}`);
let active = 0;

class RequestFailure extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function reply(response, status, data) {
  response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  response.end(JSON.stringify(data));
}

async function readChat(request) {
  if (!request.headers["content-type"]?.startsWith("application/json")) {
    throw new RequestFailure(415, "Expected JSON.");
  }
  const limit = 32_768;
  if (Number(request.headers["content-length"] ?? 0) > limit) throw new RequestFailure(413, "Request is too large.");
  let length = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > limit) throw new RequestFailure(413, "Request is too large.");
    chunks.push(chunk);
  }

  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new RequestFailure(400, "Invalid JSON."); }
  const rules = data?.messages?.[0];
  const input = data?.messages?.[1];
  if (data?.model !== model || !Array.isArray(data.messages) || data.messages.length !== 2
    || rules?.role !== "system" || typeof rules.content !== "string" || rules.content.length > 1500
    || input?.role !== "user" || typeof input.content !== "string" || !input.content.trim()
    || Buffer.byteLength(input.content) > 6500 || data.format?.type !== "object") {
    throw new RequestFailure(400, "Unsupported model request.");
  }
  return {
    model, stream: true, think: false, format: data.format,
    messages: [{ role: "system", content: rules.content }, { role: "user", content: input.content }],
    options: { temperature: 0, num_ctx: 4096, num_predict: 768 },
  };
}

const server = createServer(async (request, response) => {
  const tags = request.method === "GET" && request.url === "/api/tags";
  const chat = request.method === "POST" && request.url === "/api/chat";
  if (!tags && !chat) return reply(response, 404, { error: "Unknown model route." });
  if (!timingSafeEqual(expected, digest(request.headers.authorization ?? ""))) {
    response.setHeader("Connection", "close");
    return reply(response, 401, { error: "Model access denied." });
  }
  if (chat && active >= 2) return reply(response, 503, { error: "Model capacity reached." });
  if (chat) active++;

  const cancelled = new AbortController();
  response.on("close", () => cancelled.abort());
  try {
    const body = chat ? JSON.stringify(await readChat(request)) : undefined;
    // Fixed upstream URL per allowlisted route: request.url is never
    // concatenated into the fetch target (SSRF taint).
    const result = await fetch(tags ? "http://127.0.0.1:11434/api/tags" : "http://127.0.0.1:11434/api/chat", {
      method: request.method, headers: chat ? { "Content-Type": "application/json" } : undefined, body,
      redirect: "error", signal: AbortSignal.any([cancelled.signal, AbortSignal.timeout(chat ? 45_000 : 2_000)]),
    });
    if (!result.ok || !result.body) throw new RequestFailure(503, "Ollama is unavailable.");
    if (tags) {
      const resultData = await result.json();
      const models = Array.isArray(resultData.models) ? resultData.models : [];
      return reply(response, 200, { models: models.filter((item) => item?.name === model).map(({ name, digest }) => ({ name, digest })) });
    }
    response.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store, no-transform" });
    await pipeline(Readable.fromWeb(result.body), response);
  } catch (error) {
    if (response.destroyed) return;
    if (response.headersSent) { response.destroy(); return; }
    const failure = error instanceof RequestFailure ? error : new RequestFailure(503, "Ollama is unavailable.");
    response.setHeader("Connection", "close");
    reply(response, failure.status, { error: failure.message });
  } finally {
    if (chat) active--;
  }
});

server.headersTimeout = 5000;
server.requestTimeout = 10_000;
server.maxConnections = 24;
server.listen(11435, "127.0.0.1", () => console.log("Nexus Ollama relay is listening on 127.0.0.1:11435."));
