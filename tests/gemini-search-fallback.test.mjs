import assert from "node:assert/strict";
import test from "node:test";

process.env.NEXUS_GEMINI_KEYS = "fake-gemini";
process.env.NEXUS_GROQ_KEYS = "fake-groq";
process.env.NEXUS_OPENROUTER_KEYS = "fake-openrouter";

const { generateSearchViaGemini } = await import("../src/lib/server/providers.ts");
const { describePoolStepError } = await import("../src/lib/server/pool-step-errors.ts");
const { PoolHttpError } = await import("../src/lib/server/provider-pool.ts");

test("search grounding 404 falls back to Groq/OpenRouter with honest notice", async () => {
  const urls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).includes("generativelanguage.googleapis.com/v1beta/models/")) {
      return new Response(JSON.stringify({ error: { status: "NOT_FOUND", message: "model not found" } }), { status: 404, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: "Fallback answer." } }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const result = await generateSearchViaGemini({
      userId: "u1", input: "latest news?", deadline: Date.now() + 10000,
      maxAttempts: 3, onDispatch: () => {}, beforeDispatch: async () => {},
    });
    assert.match(result.text, /Live web search unavailable \(Gemini grounding HTTP 404\)/);
    assert.match(result.text, /Fallback answer\./);
    assert.notEqual(result.entry.provider, "Gemini");
    assert.ok(urls.some((u) => { const h = new URL(u).hostname; return h === "api.groq.com" || h === "openrouter.ai"; }));
  } finally { globalThis.fetch = original; }
});

test("image 429 explains free-tier quota 0, not transient rate limit", () => {
  const f = describePoolStepError(new PoolHttpError(429, undefined, "RESOURCE_EXHAUSTED: limit: 0"), "media");
  assert.match(f.summary, /image generation quota unavailable/);
  assert.match(f.summary, /billing/);
});

test("search grounding 404 on 2.5-flash retries next documented model and returns sources", async () => {
  const bodies = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("models/gemini-2.5-flash:generateContent")) {
      return new Response(JSON.stringify({ error: { status: "NOT_FOUND", message: "not found" } }), { status: 404, headers: { "content-type": "application/json" } });
    }
    if (u.includes("models/gemini-2.5-flash-lite:generateContent")) {
      bodies.push(JSON.parse(init.body));
      return new Response(JSON.stringify({
        candidates: [{
          content: { parts: [{ text: "Grounded answer." }] },
          groundingMetadata: { groundingChunks: [{ web: { uri: "https://example.com/news", title: "News" } }] },
        }],
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    throw new Error(`unexpected fetch ${u}`);
  };
  try {
    const result = await generateSearchViaGemini({
      userId: "u2", input: "latest?", deadline: Date.now() + 10000,
      maxAttempts: 3, onDispatch: () => {}, beforeDispatch: async () => {},
    });
    assert.match(result.text, /Grounded answer\./);
    assert.match(result.text, /Sources:/);
    assert.equal(result.entry.model, "gemini-2.5-flash-lite");
    assert.deepEqual(bodies[0].tools, [{ google_search: {} }]);
  } finally { globalThis.fetch = original; }
});

test("search grounding 429 retries next grounding model and returns sources", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("models/gemini-2.5-flash:generateContent")) {
      return new Response(JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED", message: "quota" } }), { status: 429, headers: { "content-type": "application/json" } });
    }
    if (u.includes("models/gemini-2.5-flash-lite:generateContent")) {
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "Grounded after 429." }] }, groundingMetadata: { groundingChunks: [{ web: { uri: "https://example.com/a", title: "A" } }] } }] }), { status: 200, headers: { "content-type": "application/json" } });
    }
    throw new Error(`unexpected fetch ${u}`);
  };
  try {
    const result = await generateSearchViaGemini({ userId: "u3", input: "latest?", deadline: Date.now() + 10000, maxAttempts: 3, onDispatch: () => {}, beforeDispatch: async () => {} });
    assert.match(result.text, /Grounded after 429\./);
    assert.match(result.text, /Sources:/);
    assert.equal(result.entry.model, "gemini-2.5-flash-lite");
  } finally { globalThis.fetch = original; }
});

test("search grounding 429 on all models falls back honestly without sources", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("generativelanguage.googleapis.com/v1beta/models/")) {
      return new Response(JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED", message: "quota" } }), { status: 429, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: [{ type: "text", text: "Ungrounded fallback." }] } }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const result = await generateSearchViaGemini({ userId: "u4", input: "latest?", deadline: Date.now() + 10000, maxAttempts: 3, onDispatch: () => {}, beforeDispatch: async () => {} });
    assert.match(result.text, /Live web search unavailable \(Gemini grounding HTTP 429\)/);
    assert.match(result.text, /Ungrounded fallback\./);
    assert.doesNotMatch(result.text, /Sources:/);
    assert.notEqual(result.entry.provider, "Gemini");
  } finally { globalThis.fetch = original; }
});
