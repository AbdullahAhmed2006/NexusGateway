import { createHash } from "node:crypto";
import type { Intent } from "../types";
import { isLoopback, localMode } from "./settings.ts";
import { modelCallsPerDay, registryVersion } from "./routing.ts";
import { ProviderFailure } from "./provider-recovery.ts";
import { chooseCodeProvider } from "./provider-selection.ts";
import {
  InMemoryUserQuota,
  PoolHttpError,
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
    intents: ["code"],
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
