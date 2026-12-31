import assert from "node:assert/strict";
import test from "node:test";
import {
  PoolHttpError,
  ProviderPool,
  providerRegistry,
} from "../src/lib/server/provider-pool.ts";
import {
  chatSystemPrompt,
  parseGeminiImageResponse,
  parseGeminiSearchResponse,
} from "../src/lib/server/providers.ts";

// Mock-provider tests only: fake keys, injected dispatchers, no network.

const silent = () => {};
const allProvidersEnv = {
  NEXUS_GEMINI_KEYS: "fake-gemini-a",
  NEXUS_GROQ_KEYS: "fake-groq-a",
  NEXUS_OPENROUTER_KEYS: "fake-openrouter-a",
};

test("Gemini registry entry covers chat, code, image and search", () => {
  const gemini = providerRegistry.find((entry) => entry.id === "gemini");
  assert.equal(gemini.model, "gemini-3.5-flash-lite");
  for (const capability of ["chat", "code", "image", "search"]) {
    assert.ok(gemini.capabilities.includes(capability), capability);
  }
});

test("Gemini is picked first even when its key is the most loaded", async () => {
  const pool = new ProviderPool({
    env: allProvidersEnv,
    limits: { gemini: { maxInFlight: 10 } },
    meteringSink: silent,
  });
  const held = [];
  for (let i = 0; i < 5; i++) held.push(await pool.acquire({ userId: `u${i}`, capability: "chat" }));
  assert.ok(held.every((lease) => lease.provider === "gemini"));
  held.forEach((lease) => lease.release());
});

test("Groq/OpenRouter serve only as fallback after a Gemini failure", async () => {
  const pool = new ProviderPool({ env: allProvidersEnv, meteringSink: silent });
  const seen = [];
  const result = await pool.execute({ userId: "u", capability: "chat", maxAttempts: 3 }, async (lease) => {
    seen.push(lease.provider);
    if (lease.provider === "gemini") throw new PoolHttpError(429);
    return { value: "fallback answer" };
  });
  assert.equal(seen[0], "gemini");
  assert.equal(result.value, "fallback answer");
  assert.notEqual(result.provider, "gemini");
});

test("image and search capabilities only lease Gemini keys", async () => {
  const pool = new ProviderPool({ env: allProvidersEnv, meteringSink: silent });
  for (const capability of ["image", "search"]) {
    const lease = await pool.acquire({ userId: "u", capability });
    assert.equal(lease.provider, "gemini");
    lease.release();
  }
});

test("parseGeminiImageResponse extracts inline image and caption", () => {
  const parsed = parseGeminiImageResponse({
    candidates: [{ content: { parts: [
      { text: "A mountain at sunrise" },
      { inlineData: { mimeType: "image/png", data: "aGVsbG8=" } },
    ] } }],
  });
  assert.equal(parsed.mimeType, "image/png");
  assert.equal(parsed.dataUrl, "data:image/png;base64,aGVsbG8=");
  assert.equal(parsed.caption, "A mountain at sunrise");
  assert.throws(() => parseGeminiImageResponse({ candidates: [{ content: { parts: [{ text: "no image" }] } }] }));
});

test("parseGeminiSearchResponse appends grounding sources", () => {
  const text = parseGeminiSearchResponse({
    candidates: [{
      content: { parts: [{ text: "Gold is at a record high." }] },
      groundingMetadata: { groundingChunks: [
        { web: { uri: "https://example.com/gold", title: "Gold news" } },
        { web: { uri: "https://example.com/gold", title: "Gold news" } },
      ] },
    }],
  });
  assert.match(text, /Gold is at a record high\./);
  assert.match(text, /Sources:\n- Gold news: https:\/\/example\.com\/gold/);
  assert.equal(text.match(/example\.com/g).length, 1);
});

test("chat system prompt explains Nexus Gateway and language matching", () => {
  assert.match(chatSystemPrompt, /Nexus Gateway/);
  assert.match(chatSystemPrompt, /Roman Urdu/);
  assert.match(chatSystemPrompt, /Gemini is the primary model/);
});
