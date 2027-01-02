import { createHash } from "node:crypto";
import type { Intent } from "../types";
import { isLoopback, localMode } from "./settings.ts";
import { modelCallsPerDay, registryVersion } from "./routing.ts";
import { ProviderFailure } from "./provider-recovery.ts";
import { chooseCodeProvider } from "./provider-selection.ts";
import {
  InMemoryUserQuota,
  PoolHttpError,
  PoolQueueTimeoutError,
  ProviderPool,
  providerRegistry,
} from "./provider-pool.ts";
import type { PoolProviderId, PoolSnapshot } from "./provider-pool.ts";
import { parseOllamaUsage } from "./token-usage.ts";
import type { MeasuredTokenUsage } from "./token-usage.ts";
export { ProviderFailure };
export { PoolHttpError, PoolQuotaError, PoolQueueTimeoutError, PoolUnavailableError } from "./provider-pool.ts";

const approvedModels = {
  "gemma4:e4b": "c6eb396dbd5992bbe3f5cdb947e8bbc0ee413d7c17e2beaae69f5d569cf982eb",
} as const;

export type ModelProfile = {
  id: string;
  version: string;
  provider: string;
  model: string;
  intents: readonly Intent[];
  status: "active" | "unconfigured" | "retired";
  environment: "on-premises" | "external" | "local";
  active: boolean;
  inputCharacters: number;
  dailyCallLimit?: number;
  outputProtocol: string;
  billing: string;
  reviewedAt: string;
  kind: "model" | "index" | "example";
};

type OllamaModel = keyof typeof approvedModels;
export type CodeProvider = { entry: ModelProfile; base: URL; token?: string; digest: string };
export type CodeOutput = { summary: string; language: string; code: string };

const schema = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "language", "code"],
  properties: {
    summary: { type: "string", maxLength: 500 },
    language: { type: "string", maxLength: 24 },
    code: { type: "string", maxLength: 12000, minLength: 1 },
  },
};

const inputCharacters = 3500;

export function codeInputFits(input: string) {
  return input.length <= inputCharacters && Buffer.byteLength(input, "utf8") <= 6500;
}

function selectedModel() {
  const name = process.env.NEXUS_OLLAMA_MODEL ?? "gemma4:e4b";
  return Object.hasOwn(approvedModels, name) ? name as OllamaModel : null;
}

function endpoint(raw: string | undefined, token: string | undefined, external: boolean) {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.search || url.hash) return null;
    const local = localMode && !external && url.protocol === "http:" && isLoopback(url.hostname);
    if (!local && (url.protocol !== "https:" || !token)) return null;
    url.pathname = url.pathname.replace(/\/?$/, "/");
    return url;
  } catch {
    return null;
  }
}

function profiles() {
  const model = selectedModel();
  return [
    { id: "ollama-on-premises", external: false, url: process.env.NEXUS_OLLAMA_URL, token: process.env.NEXUS_OLLAMA_TOKEN },
    { id: "ollama-external", external: true, url: process.env.NEXUS_REMOTE_OLLAMA_URL, token: process.env.NEXUS_REMOTE_OLLAMA_TOKEN },
  ].map(({ id, external, url, token }) => {
    const base = endpoint(url, token, external);
    const active = Boolean(base && model);
    const entry: ModelProfile = {
      id, version: registryVersion, provider: "Ollama", model: model ?? "Unavailable",
      intents: ["code"], status: active ? "active" : "unconfigured",
      environment: external ? "external" : "on-premises", active, inputCharacters, dailyCallLimit: modelCallsPerDay,
      outputProtocol: "NDJSON with validated source objects",
      billing: "Owner-operated model service",
      reviewedAt: "2026-12-09", kind: "model",
    };
    return { entry, adapter: base && model ? { entry, base, token, digest: approvedModels[model] } : null };
  });
}

// IR-03 provider pool (Gemini/Groq/OpenRouter key lists). One pool per
// server instance; with no NEXUS_*_KEYS configured it is inert and every
// path below behaves exactly as before. The in-memory per-user quota is
// a burst guard in front of the pool; the database daily model-call
// allowance in chat.ts remains authoritative.
let cachedPool: ProviderPool | null = null;

export function getProviderPool(): ProviderPool {
  cachedPool ??= new ProviderPool({ quotaChecker: new InMemoryUserQuota({ rpm: 20 }) });
  return cachedPool;
}

export function poolConfigured() {
  return getProviderPool().configured;
}

/** Gemini keys configured: image generation and grounded search need them. */
export function geminiConfigured() {
  return getProviderPool().keyCountFor("gemini") > 0;
}

export function poolSnapshot(): PoolSnapshot {
  return getProviderPool().snapshot();
}

export function providerPoolEntry(provider?: PoolProviderId, model?: string): ModelProfile {
  const registryEntry = providerRegistry.find((entry) => entry.id === provider);
  return {
    id: registryEntry ? `pool-${registryEntry.id}` : "provider-pool",
    version: registryVersion,
    provider: registryEntry?.displayName ?? "Provider pool",
    model: model ?? registryEntry?.model ?? "Multiple",
    intents: registryEntry?.id === "gemini" ? ["chat", "code", "search", "media"] : ["chat", "code"],
    status: registryEntry && getProviderPool().keyCountFor(registryEntry.id) > 0 ? "active" : "unconfigured",
    environment: "external",
    active: Boolean(registryEntry && getProviderPool().keyCountFor(registryEntry.id) > 0),
    inputCharacters,
    dailyCallLimit: modelCallsPerDay,
    outputProtocol: "OpenAI-compatible chat completions with validated source objects",
    billing: registryEntry ? `Owner-supplied API keys (${registryEntry.costTier})` : "Owner-supplied API keys",
    reviewedAt: "2026-12-28",
    kind: "model",
  };
}

export function getModelRegistry(): ModelProfile[] {
  return [
    {
      id: "postgres-document-index", version: registryVersion, provider: "PostgreSQL", model: "Hybrid BM25 + local hashed-vector index (not MiniLM/Chroma)",
      intents: ["document"], status: "active", environment: "local", active: true,
      inputCharacters: 12000, outputProtocol: "Owner-scoped evidence", billing: "No model charge",
      reviewedAt: "2026-12-09", kind: "index",
    },
    ...profiles().map(({ entry }) => entry),
    ...providerRegistry.map((entry) => providerPoolEntry(entry.id)),
    {
      id: "nexus-local-preview", version: "1.0.0", provider: "Nexus Gateway", model: "Curated examples",
      intents: ["code"], status: localMode ? "active" : "retired", environment: "local", active: localMode,
      inputCharacters: 12000, outputProtocol: "Source example", billing: "No model charge",
      reviewedAt: "2026-12-09", kind: "example",
    },
    {
      id: "nexus-local-preview", version: "0.1.0", provider: "Nexus Gateway", model: "Legacy examples",
      intents: ["code"], status: "retired", environment: "local", active: false,
      inputCharacters: 2000, outputProtocol: "Text", billing: "No model charge",
      reviewedAt: "2026-12-09", kind: "example",
    },
  ];
}

function providerHeaders(adapter: CodeProvider) {
  return { "Content-Type": "application/json", ...(adapter.token ? { Authorization: "Bearer " + adapter.token } : {}) };
}

async function ping(adapter: CodeProvider) {
  try {
    const response = await fetch(new URL("api/tags", adapter.base), {
      headers: providerHeaders(adapter), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) return false;
    const data = await response.json();
    return Array.isArray(data.models) && data.models.some((entry: { name?: string; digest?: string }) =>
      entry.name === adapter.entry.model && entry.digest === adapter.digest);
  } catch {
    return false;
  }
}

export async function selectCodeProvider(allowRemote: boolean, input: string, exclude?: string) {
  if (!codeInputFits(input)) return null;
  return chooseCodeProvider(profiles().map(({ adapter }) => adapter), allowRemote, ping, exclude);
}

// Release readiness is about whether a model service is configured for
// the deployment, not about any one user's external-provider consent
// (that stays per-user, default off). A configured provider pool or a
// reachable Ollama profile (local or external) makes the service ready.
export async function modelServiceReady() {
  if (poolConfigured()) return true;
  return Boolean(await selectCodeProvider(true, "release check"));
}

export function hasConfiguredModel(allowRemote: boolean) {
  if (profiles().some(({ adapter }) => adapter && (allowRemote || adapter.entry.environment !== "external"))) {
    return true;
  }
  // Pool providers are external services: they count only with consent.
  return allowRemote && poolConfigured();
}

export function remoteProviderKey() {
  const adapter = profiles().find(({ entry }) => entry.environment === "external")?.adapter;
  const ollamaKey = adapter
    ? createHash("sha256").update(adapter.base.href).update(":").update(adapter.digest).digest("hex")
    : null;
  const poolFingerprint = getProviderPool().fingerprint();
  // No pool keys: byte-identical to the previous consent binding, so
  // existing external-Ollama consent is untouched. With pool keys, the
  // binding covers the pool configuration too, so consent given for a
  // different external destination set does not silently extend to it;
  // the owner allows the new set explicitly.
  if (!poolFingerprint) return ollamaKey;
  return createHash("sha256").update(ollamaKey ?? "").update(":").update(poolFingerprint).digest("hex");
}

export function parseCodeOutput(content: string): CodeOutput {
  const candidates = [content.trim()];
  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidates.push(fenced[1].trim());
  const start = content.indexOf("{"); const end = content.lastIndexOf("}");
  if (start >= 0 && end > start) candidates.push(content.slice(start, end + 1));
  for (const candidate of candidates) {
    try {
      const result: unknown = JSON.parse(candidate);
      if (!result || typeof result !== "object") continue;
      const { summary, language, code } = result as Partial<CodeOutput>;
      if (typeof code !== "string" || !code.trim() || code.length > 12000) continue;
      const lang = typeof language === "string" && /^[a-zA-Z0-9_+#-]{1,24}$/.test(language) ? language.toLowerCase() : "text";
      const sum = typeof summary === "string" && summary.trim() ? summary.trim().slice(0, 500) : "Generated source";
      return { summary: sum, language: lang, code };
    } catch { /* try next candidate */ }
  }
  const codeFence = content.match(/```([a-zA-Z0-9_+#-]{1,24})?\s*\n([\s\S]*?)```/);
  if (codeFence && codeFence[2].trim() && codeFence[2].length <= 12000) {
    return { summary: "Generated source", language: (codeFence[1] || "text").toLowerCase(), code: codeFence[2].trim() };
  }
  throw new ProviderFailure("format");
}
function parseCode(content: string): CodeOutput { return parseCodeOutput(content); }

function codeRules(repair: boolean) {
  return "Answer with a JSON object containing summary, language and code. "
    + "Use no Markdown fences. Return the source as text. Do not call tools or run commands."
    + (repair ? " The earlier response was malformed. Conform to every JSON field and limit." : "");
}

export async function generateCode(adapter: CodeProvider, input: string, repair: boolean, deadline: number, onDispatch: () => void, onUsage?: (usage: MeasuredTokenUsage) => void) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new ProviderFailure("timed-out");
  const signal = AbortSignal.timeout(remaining);
  const rules = codeRules(repair);
  try {
    onDispatch();
    const response = await fetch(new URL("api/chat", adapter.base), {
      method: "POST", headers: providerHeaders(adapter), cache: "no-store", redirect: "error", signal,
      body: JSON.stringify({
        model: adapter.entry.model, stream: true, think: false, format: schema,
        messages: [{ role: "system", content: rules }, { role: "user", content: input }],
        options: { temperature: 0, num_ctx: 4096, num_predict: 768 },
      }),
    });
    if (!response.ok || !response.body) throw new ProviderFailure("unavailable");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let queue = "";
    let output = "";
    let complete = false;
    let usageReported = false;
    let bytes = 0;
    function consume(line: string) {
      if (!line.trim()) return;
      let frame: { error?: unknown; done?: boolean; message?: { content?: unknown }; prompt_eval_count?: unknown; eval_count?: unknown };
      try { frame = JSON.parse(line); } catch { throw new ProviderFailure("format"); }
      if (frame.error) throw new ProviderFailure("unavailable");
      if (typeof frame.message?.content === "string") output += frame.message.content;
      if (frame.done) {
        complete = true;
        // SM-04: capture measured counts before parseCode, so a
        // format-repair attempt still records the tokens it consumed.
        // Missing/invalid counts report nothing; the caller records
        // that attempt as usage unknown (null), never zero.
        if (!usageReported) {
          const usage = parseOllamaUsage(frame);
          if (usage) {
            usageReported = true;
            onUsage?.(usage);
          }
        }
      }
    }
    try {
      for (;;) {
        const { done, value } = await reader.read();
        bytes += value?.byteLength ?? 0;
        if (bytes > 384_000 || output.length > 20_000) throw new ProviderFailure("format");
        queue += decoder.decode(value, { stream: !done });
        const lines = queue.split("\n");
        queue = lines.pop() ?? "";
        lines.forEach(consume);
        if (done) { consume(queue); break; }
      }
    } finally {
      await reader.cancel().catch(() => null);
    }
    if (!complete) throw new ProviderFailure("unavailable");
    return parseCode(output);
  } catch (error) {
    if (error instanceof ProviderFailure) throw error;
    throw new ProviderFailure(signal.aborted ? "timed-out" : "unavailable");
  }
}

function retryAfterMs(response: Response): number | undefined {
  const raw = response.headers.get("retry-after");
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 300_000);
  const at = Date.parse(raw);
  if (!Number.isNaN(at)) return Math.min(Math.max(at - Date.now(), 0), 300_000);
  return undefined;
}

export type PoolCodeResult = {
  output: CodeOutput;
  entry: ModelProfile;
  maskedKeyId: string;
  attempts: number;
};

/**
 * IR-03 dispatch through the provider pool. Callers must already hold
 * external-provider consent; `beforeDispatch` re-checks it before every
 * attempt (including retries) and may throw ProviderFailure("consent").
 * Key values go only into the Authorization header of the provider
 * request: they are never logged or included in errors.
 */
export async function generateCodeViaPool(options: {
  userId: string;
  input: string;
  repair: boolean;
  deadline: number;
  maxAttempts: number;
  onDispatch: () => void;
  beforeDispatch: () => Promise<void>;
}): Promise<PoolCodeResult> {
  const { userId, input, repair, deadline, maxAttempts, onDispatch, beforeDispatch } = options;
  if (!codeInputFits(input)) throw new ProviderFailure("unavailable");
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new ProviderFailure("timed-out");
  const result = await getProviderPool().execute(
    {
      userId,
      capability: "code",
      maxAttempts,
      queueTimeoutMs: Math.max(0, Math.min(15_000, remaining - 1_000)),
    ignoreCooldown: options.ignoreCooldown,
    },
    async (lease) => {
      await beforeDispatch();
      const attemptRemaining = deadline - Date.now();
      if (attemptRemaining <= 0) throw new ProviderFailure("timed-out");
      onDispatch();
      let response: Response;
      try {
        response = await fetch(`${lease.baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${lease.apiKey}`,
          },
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(attemptRemaining),
          body: JSON.stringify({
            model: lease.model,
            temperature: 0,
            max_tokens: 2048,
            messages: [
              { role: "system", content: codeRules(repair) },
              { role: "user", content: input },
            ],
          }),
        });
      } catch {
        if (Date.now() >= deadline) throw new ProviderFailure("timed-out");
        // Network failure before a response: pool falls back to next key.
        throw new PoolHttpError(0);
      }
      if (!response.ok) {
        const retryAfter = retryAfterMs(response);
        await response.body?.cancel().catch(() => null);
        throw new PoolHttpError(response.status, retryAfter);
      }
      if (Number(response.headers.get("content-length") ?? 0) > 512_000) {
        await response.body?.cancel().catch(() => null);
        throw new ProviderFailure("format");
      }
      let data: {
        choices?: { message?: { content?: unknown } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      try {
        data = await response.json();
      } catch {
        throw new ProviderFailure("format");
      }
      const content = data.choices?.[0]?.message?.content;
      if (typeof content !== "string" || content.length > 20_000) throw new ProviderFailure("format");
      return {
        value: parseCode(content),
        tokens: data.usage
          ? {
              prompt: data.usage.prompt_tokens,
              completion: data.usage.completion_tokens,
              total: data.usage.total_tokens,
            }
          : undefined,
      };
    },
  );
  return {
    output: result.value,
    entry: providerPoolEntry(result.provider, result.model),
    maskedKeyId: result.maskedKeyId,
    attempts: result.attempts,
  };
}

// ---------------------------------------------------------------------------
// Gemini-primary chat, grounded search and image generation.
//
// Chat goes through the same provider pool as code (Gemini first, Groq /
// OpenRouter fallback on provider failure). Search and image generation
// use Gemini's native Generative Language API with the same owner-supplied
// NEXUS_GEMINI_KEYS key from the pool lease: keys go only into request
// headers and are never logged or returned. Callers must already hold
// external-provider consent; `beforeDispatch` re-checks it per attempt.
// ---------------------------------------------------------------------------

export const GEMINI_IMAGE_MODEL = "gemini-2.5-flash-image";
// Search grounding is free (1500 RPD) only on Gemini 2.5 group; Gemini 3+
// grounding quota is 0 on free tier (verified AI Studio rate limits
// 2026-12-31), so search stays on 2.5-flash while chat uses Flash Lite.
export const GEMINI_SEARCH_MODEL = "gemini-2.5-flash";
// Documented grounding-capable IDs, tried in order on HTTP 404/400
// (model retired / not enabled for the key's project). All use the
// documented REST shape tools:[{google_search:{}}] on v1beta.
export const GEMINI_SEARCH_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash",
  "gemini-flash-latest",
] as const;
// Free Flash TTS (3 RPM / 10 RPD). No server TTS code path exists yet
// (voice input is browser Web Speech); config ready for when it lands.
export const GEMINI_TTS_MODEL = "gemini-2.5-flash-preview-tts";
export const POLLINATIONS_IMAGE_MODEL = "flux";

export const chatSystemPrompt = [
  "You are Nexus Gateway, a helpful AI assistant inside the Nexus Gateway workspace.",
  "Nexus Gateway is a multi-model LLM gateway: a supervisor router sends each task to a specialised worker (chat, coding, document search over uploaded files, web research, media generation) and shows a routing trace naming the provider and model that answered.",
  "Answer the user's message directly and helpfully in the user's own language and script, including Roman Urdu when they write Roman Urdu.",
  "If asked which model or provider is answering, say the routing trace below the answer names the exact provider and model for this reply; Gemini is the primary model and other providers are only fallback.",
  "Use plain text or light Markdown. Do not claim to have browsed the web or generated media in this chat reply.",
].join(" ");

export type PoolDispatchOptions = {
  userId: string;
  input: string;
  deadline: number;
  maxAttempts: number;
  onDispatch: () => void;
  beforeDispatch: () => Promise<void>;
  onlyProviders?: ReadonlySet<PoolProviderId>;
  systemPrompt?: string;
  ignoreCooldown?: boolean;
};

export type PoolTextResult = {
  text: string;
  entry: ModelProfile;
  maskedKeyId: string;
  attempts: number;
};

async function poolFetch(url: string, init: RequestInit, deadline: number, followRedirects = false): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      cache: "no-store",
      redirect: followRedirects ? "follow" : "error",
      signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
    });
  } catch {
    if (Date.now() >= deadline) throw new ProviderFailure("timed-out");
    throw new PoolHttpError(0);
  }
  if (!response.ok) {
    const retryAfter = retryAfterMs(response);
    // Capture a sanitised provider detail (status/message, capped) so
    // quota-0 / model-unavailable failures are diagnosable. Never log
    // or return keys; Google error bodies do not contain them.
    let detail: string | undefined;
    try {
      const body = await response.text();
      const parsed = JSON.parse(body) as { error?: { status?: unknown; message?: unknown } };
      const msg = typeof parsed.error?.message === "string" ? parsed.error.message : "";
      const status = typeof parsed.error?.status === "string" ? parsed.error.status : "";
      detail = [status, msg].filter(Boolean).join(": ").slice(0, 300) || undefined;
    } catch { /* detail is best-effort */ }
    throw new PoolHttpError(response.status, retryAfter, detail);
  }
  return response;
}

async function readJsonCapped(response: Response, capBytes: number): Promise<unknown> {
  if (Number(response.headers.get("content-length") ?? 0) > capBytes) {
    await response.body?.cancel().catch(() => null);
    throw new ProviderFailure("format");
  }
  let text: string;
  try {
    text = await response.text();
  } catch {
    // A body-stream failure is a provider availability problem, not an
    // unknown crash for the generic step handler.
    throw new ProviderFailure("unavailable");
  }
  if (text.length > capBytes) throw new ProviderFailure("format");
  try {
    return JSON.parse(text);
  } catch {
    throw new ProviderFailure("format");
  }
}

function poolExecuteOptions(options: PoolDispatchOptions, capability: "chat" | "search" | "image", onlyProviders?: ReadonlySet<PoolProviderId>) {
  const remaining = options.deadline - Date.now();
  if (remaining <= 0) throw new ProviderFailure("timed-out");
  return {
    userId: options.userId,
    capability,
    onlyProviders: onlyProviders ?? options.onlyProviders,
    maxAttempts: options.maxAttempts,
    queueTimeoutMs: Math.max(0, Math.min(15_000, remaining - 1_000)),
    ignoreCooldown: options.ignoreCooldown,
  };
}

/** General chat through the pool: Gemini first, Groq/OpenRouter fallback. */
export async function generateChatViaPool(options: PoolDispatchOptions): Promise<PoolTextResult> {
  const { input, deadline, onDispatch, beforeDispatch } = options;
  const result = await getProviderPool().execute(poolExecuteOptions(options, "chat"), async (lease) => {
    await beforeDispatch();
    onDispatch();
    const response = await poolFetch(`${lease.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${lease.apiKey}` },
      body: JSON.stringify({
        model: lease.model,
        temperature: 0.4,
        max_tokens: 2048,
        messages: [
          { role: "system", content: options.systemPrompt ?? chatSystemPrompt },
          { role: "user", content: input },
        ],
      }),
    }, deadline);
    const data = await readJsonCapped(response, 512_000) as {
      choices?: { message?: { content?: unknown } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };
    const rawContent = data.choices?.[0]?.message?.content;
    const content = typeof rawContent === "string" ? rawContent
      : Array.isArray(rawContent)
        ? rawContent.map((part) => typeof part === "string" ? part
          : part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
            ? (part as { text: string }).text : "").join("")
        : "";
    if (!content.trim() || content.length > 20_000) {
      throw new ProviderFailure("format");
    }
    return {
      value: content.trim(),
      tokens: data.usage
        ? { prompt: data.usage.prompt_tokens, completion: data.usage.completion_tokens, total: data.usage.total_tokens }
        : undefined,
    };
  });
  return {
    text: result.value,
    entry: providerPoolEntry(result.provider, result.model),
    maskedKeyId: result.maskedKeyId,
    attempts: result.attempts,
  };
}

type GeminiPart = {
  text?: unknown;
  inlineData?: { mimeType?: unknown; data?: unknown };
  inline_data?: { mime_type?: unknown; data?: unknown };
};
type GeminiCandidate = {
  content?: { parts?: GeminiPart[] };
  groundingMetadata?: {
    groundingChunks?: { web?: { uri?: unknown; title?: unknown } }[];
  };
};

function geminiParts(data: unknown): { parts: GeminiPart[]; candidate: GeminiCandidate } {
  const candidate = (data as { candidates?: GeminiCandidate[] })?.candidates?.[0];
  const parts = candidate?.content?.parts;
  if (!candidate || !Array.isArray(parts)) throw new ProviderFailure("format");
  return { parts, candidate };
}

/** Extract answer text plus grounding sources from a Gemini search reply. */
export function parseGeminiSearchResponse(data: unknown): string {
  const { parts, candidate } = geminiParts(data);
  const text = parts.map((part) => (typeof part.text === "string" ? part.text : "")).join("").trim();
  if (!text || text.length > 20_000) throw new ProviderFailure("format");
  const sources: string[] = [];
  for (const chunk of candidate.groundingMetadata?.groundingChunks ?? []) {
    const uri = chunk.web?.uri;
    if (typeof uri !== "string" || !/^https:\/\//.test(uri)) continue;
    const title = typeof chunk.web?.title === "string" && chunk.web.title.trim() ? chunk.web.title.trim() : uri;
    const line = `- ${title}: ${uri}`;
    if (!sources.includes(line)) sources.push(line);
    if (sources.length >= 8) break;
  }
  return sources.length ? `${text}\n\nSources:\n${sources.join("\n")}` : text;
}

/** Extract the generated image (and any caption text) from a Gemini reply. */
export function parseGeminiImageResponse(data: unknown): { mimeType: string; dataUrl: string; caption: string } {
  const { parts } = geminiParts(data);
  const caption = parts.map((part) => (typeof part.text === "string" ? part.text : "")).join(" ").trim().slice(0, 500);
  for (const part of parts) {
    const inline = part.inlineData ?? (part.inline_data
      ? { mimeType: part.inline_data.mime_type, data: part.inline_data.data }
      : undefined);
    if (!inline) continue;
    const mimeType = typeof inline.mimeType === "string" ? inline.mimeType : "";
    const base64 = typeof inline.data === "string" ? inline.data : "";
    if (!/^image\/(png|jpeg|webp)$/.test(mimeType)) continue;
    // Cap the stored artifact: results persist as JSON on the turn.
    if (!base64 || base64.length > 4_000_000 || !/^[A-Za-z0-9+/=]+$/.test(base64)) continue;
    return { mimeType, dataUrl: `data:${mimeType};base64,${base64}`, caption };
  }
  throw new ProviderFailure("format");
}

async function geminiNativeGenerate(
  options: PoolDispatchOptions,
  capability: "search" | "image",
  model: string,
  body: Record<string, unknown>,
  capBytes: number,
) {
  const { deadline, onDispatch, beforeDispatch } = options;
  return getProviderPool().execute(poolExecuteOptions(options, capability), async (lease) => {
    await beforeDispatch();
    onDispatch();
    const response = await poolFetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": lease.apiKey },
        body: JSON.stringify(body),
      },
      deadline,
    );
    const data = await readJsonCapped(response, capBytes) as {
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
    };
    return {
      value: data,
      tokens: data.usageMetadata
        ? {
            prompt: data.usageMetadata.promptTokenCount,
            completion: data.usageMetadata.candidatesTokenCount,
            total: data.usageMetadata.totalTokenCount,
          }
        : undefined,
    };
  });
}

/**
 * Web research via Gemini Google Search grounding (gemini-2.5-flash,
 * v1beta generateContent, tools:[{google_search:{}}] — the documented
 * REST shape). Live 2026-12-31 this returned HTTP 404 while plain
 * Gemini chat worked, i.e. grounding is unavailable for this
 * key/project/tier, not a model-name typo. On any grounding failure
 * fall back to Groq/OpenRouter text with an honest notice that live
 * search did not run; never present it as grounded.
 */
export async function generateSearchViaGemini(options: PoolDispatchOptions): Promise<PoolTextResult> {
  let lastError: unknown = null;
  let lastHttpStatus: number | null = null;
  for (const [index, model] of GEMINI_SEARCH_MODELS.entries()) {
    try {
      const result = await geminiNativeGenerate({ ...options, ignoreCooldown: index > 0 }, "search", model, {
        contents: [{ role: "user", parts: [{ text: options.input }] }],
        tools: [{ google_search: {} }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 2048 },
      }, 1_000_000);
      return {
        text: parseGeminiSearchResponse(result.value),
        entry: providerPoolEntry(result.provider, model),
        maskedKeyId: result.maskedKeyId,
        attempts: result.attempts,
      };
    } catch (error) {
      if (error instanceof ProviderFailure && error.category === "consent") throw error;
      lastError = error;
      const status = error instanceof PoolHttpError ? error.status : null;
      if (status) lastHttpStatus = status;
      // 404/400: model missing/unsupported. 429/403: grounding quota
      // exhausted for this model/key — the next documented model has
      // its own quota bucket and the pool rotates keys per attempt,
      // so try it before giving up on grounded search. A format
      // failure (empty/unparseable grounding reply) likewise gets
      // one chance on the next model.
      const formatFailure = error instanceof ProviderFailure && error.category === "format";
      if (error instanceof PoolQueueTimeoutError) break;
      if (!formatFailure && status !== 404 && status !== 400 && status !== 429 && status !== 403) break;
    }
  }
  const status = lastHttpStatus;
  const fallbackPrompt = "You are Nexus Gateway. Live web search is unavailable for this request. "
    + "Answer from your own knowledge, say clearly that you could not browse and the "
    + "information may be outdated, and do not invent sources or URLs. Answer in the user's language.";
  let fallback: PoolTextResult;
  try {
    fallback = await generateChatViaPool({
      ...options,
      onlyProviders: new Set<PoolProviderId>(["groq", "cerebras", "sambanova", "openrouter"]),
      systemPrompt: fallbackPrompt,
    });
  } catch (fallbackError) {
    if (fallbackError instanceof ProviderFailure && fallbackError.category === "consent") throw fallbackError;
    // Last honest fallback: Gemini chat (no grounding tool). Still
    // labelled ungrounded below; never presented as live search.
    fallback = await generateChatViaPool({
      ...options,
      onlyProviders: new Set<PoolProviderId>(["gemini"]),
      systemPrompt: fallbackPrompt,
    });
  }
  return {
    ...fallback,
    text: `Live web search unavailable${status ? ` (Gemini grounding HTTP ${status})` : ""}; `
      + `answering from model knowledge instead, which may be outdated.\n\n${fallback.text}`,
  };
}

export type PoolImageResult = {
  image: { mimeType: string; dataUrl: string };
  caption: string;
  entry: ModelProfile;
  maskedKeyId: string;
  attempts: number;
};

/** Image generation via the Gemini image model on the same pool key. */
export async function generateImageViaGemini(options: PoolDispatchOptions): Promise<PoolImageResult> {
  const result = await geminiNativeGenerate(options, "image", GEMINI_IMAGE_MODEL, {
    contents: [{ role: "user", parts: [{ text: options.input }] }],
    generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
  }, 6_000_000);
  const parsed = parseGeminiImageResponse(result.value);
  return {
    image: { mimeType: parsed.mimeType, dataUrl: parsed.dataUrl },
    caption: parsed.caption,
    entry: providerPoolEntry(result.provider, GEMINI_IMAGE_MODEL),
    maskedKeyId: result.maskedKeyId,
    attempts: result.attempts,
  };
}

export function pollinationsImageUrl(prompt: string, model: string = POLLINATIONS_IMAGE_MODEL): string {
  const seed = createHash("sha256").update(prompt).digest("hex").slice(0, 8);
  return `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt.slice(0, 1000))}`
    + `?model=${model}&width=1024&height=1024&nologo=true&private=true&referrer=nexusgateway.vercel.app&seed=${parseInt(seed, 16) % 1_000_000}`;
}

function sniffImageMime(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 12 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}

export function pollinationsEntry(): ModelProfile {
  return {
    id: "pollinations-flux", version: registryVersion, provider: "Pollinations",
    model: `Flux (${POLLINATIONS_IMAGE_MODEL})`, intents: ["media"], status: "active",
    environment: "external", active: true, inputCharacters, dailyCallLimit: modelCallsPerDay,
    outputProtocol: "Free image generation (no API key)", billing: "Free tier, no key",
    reviewedAt: "2026-12-31", kind: "model",
  };
}

/**
 * Free image generation: Pollinations Flux first (no key, no quota-0
 * problem like Nano Banana on free tier), Gemini Nano Banana as
 * fallback when Pollinations fails and Gemini keys are configured
 * (works once billing is enabled). Consent re-checked before dispatch;
 * trace entry names the provider that actually generated the image.
 */
export async function generateImageViaPool(options: PoolDispatchOptions): Promise<PoolImageResult> {
  await options.beforeDispatch();
  options.onDispatch();
  let lastError: unknown = null;
  let lastHttpStatus: number | null = null;
  for (const model of [POLLINATIONS_IMAGE_MODEL, "turbo"]) {
    try {
      const url = pollinationsImageUrl(options.input, model);
      // Pollinations answers with a redirect to the generated file, so
      // redirects must be followed here (poolFetch defaults to error).
      const response = await poolFetch(url, { method: "GET", headers: { Accept: "image/*" } }, options.deadline, true);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (!bytes.length || bytes.length > 3_000_000) throw new ProviderFailure("format");
      const declared = (response.headers.get("content-type") ?? "").split(";")[0].trim();
      const mimeType = sniffImageMime(bytes) ?? (/^image\/(png|jpeg|webp)$/.test(declared) ? declared : null);
      if (!mimeType) throw new ProviderFailure("format");
      return {
        image: { mimeType, dataUrl: `data:${mimeType};base64,${bytes.toString("base64")}` },
        caption: `Generated image (Pollinations ${model}, free)`,
        entry: pollinationsEntry(),
        maskedKeyId: "pollinations-free",
        attempts: model === POLLINATIONS_IMAGE_MODEL ? 1 : 2,
      };
    } catch (error) {
      if (error instanceof ProviderFailure && error.category === "consent") throw error;
      lastError = error;
    }
  }
  if (!geminiConfigured()) throw lastError;
  return generateImageViaGemini(options);
}
