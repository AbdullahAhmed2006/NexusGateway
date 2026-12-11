import { createHash } from "node:crypto";
import type { Intent } from "../types";
import { isLoopback, localMode } from "./settings";
import { modelCallsPerDay, registryVersion } from "./routing";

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

export function getModelRegistry(): ModelProfile[] {
  return [
    {
      id: "postgres-document-index", version: registryVersion, provider: "PostgreSQL", model: "Term index",
      intents: ["document"], status: "active", environment: "local", active: true,
      inputCharacters: 12000, outputProtocol: "Owner-scoped evidence", billing: "No model charge",
      reviewedAt: "2026-12-09", kind: "index",
    },
    ...profiles().map(({ entry }) => entry),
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
  for (const { adapter } of profiles()) {
    if (!adapter || (!allowRemote && adapter.entry.environment === "external")) continue;
    if (adapter.entry.id === exclude) continue;
    if (await ping(adapter)) return adapter;
  }
  return null;
}

export function hasConfiguredModel(allowRemote: boolean) {
  return profiles().some(({ adapter }) => adapter && (allowRemote || adapter.entry.environment !== "external"));
}

export function remoteProviderKey() {
  const adapter = profiles().find(({ entry }) => entry.environment === "external")?.adapter;
  return adapter ? createHash("sha256").update(adapter.base.href).update(":").update(adapter.digest).digest("hex") : null;
}

export class ProviderFailure extends Error {
  constructor(readonly category: "format" | "unavailable" | "timed-out" | "consent") {
    super("The configured model did not finish this task.");
  }
}

function parseCode(content: string): CodeOutput {
  try {
    const result: unknown = JSON.parse(content);
    if (!result || typeof result !== "object") throw new Error("Missing source");
    const { summary, language, code } = result as Partial<CodeOutput>;
    if (typeof summary !== "string" || summary.length > 500
      || typeof language !== "string" || !/^[a-zA-Z0-9_+#-]{1,24}$/.test(language)
      || typeof code !== "string" || !code.trim() || code.length > 12000) throw new Error("Invalid source");
    return { summary: summary.trim() || "Generated source", language: language.toLowerCase(), code };
  } catch {
    throw new ProviderFailure("format");
  }
}

export async function generateCode(adapter: CodeProvider, input: string, repair: boolean, deadline: number, onDispatch: () => void) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new ProviderFailure("timed-out");
  const signal = AbortSignal.timeout(remaining);
  const rules = "Answer with a JSON object containing summary, language and code. "
    + "Use no Markdown fences. Return the source as text. Do not call tools or run commands."
    + (repair ? " The earlier response was malformed. Conform to every JSON field and limit." : "");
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
    let bytes = 0;
    function consume(line: string) {
      if (!line.trim()) return;
      let frame: { error?: unknown; done?: boolean; message?: { content?: unknown } };
      try { frame = JSON.parse(line); } catch { throw new ProviderFailure("format"); }
      if (frame.error) throw new ProviderFailure("unavailable");
      if (typeof frame.message?.content === "string") output += frame.message.content;
      if (frame.done) complete = true;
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
