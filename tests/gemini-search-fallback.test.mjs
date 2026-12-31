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
    if (String(url).includes("generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent")) {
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
    assert.ok(urls.some((u) => u.includes("api.groq.com") || u.includes("openrouter.ai")));
  } finally { globalThis.fetch = original; }
});

test("image 429 explains free-tier quota 0, not transient rate limit", () => {
  const f = describePoolStepError(new PoolHttpError(429, undefined, "RESOURCE_EXHAUSTED: limit: 0"), "media");
  assert.match(f.summary, /image generation quota unavailable/);
  assert.match(f.summary, /billing/);
});
