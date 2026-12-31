import assert from "node:assert/strict";
import test from "node:test";
import { PoolHttpError, ProviderPool, providerRegistry } from "../src/lib/server/provider-pool.ts";
import {
  GEMINI_SEARCH_MODEL, GEMINI_TTS_MODEL, generateImageViaPool, pollinationsImageUrl,
} from "../src/lib/server/providers.ts";

const silent = () => {};

test("free model config: Flash Lite chat 500 RPD, 2.5 grounding, Flash TTS", () => {
  const gemini = providerRegistry.find((e) => e.id === "gemini");
  assert.equal(gemini.model, "gemini-3.5-flash-lite");
  assert.equal(gemini.defaultRpm, 15);
  assert.equal(gemini.defaultRpd, 500);
  assert.equal(GEMINI_SEARCH_MODEL, "gemini-2.5-flash");
  assert.match(GEMINI_TTS_MODEL, /flash.*tts/);
  for (const id of ["cerebras", "sambanova"]) {
    const entry = providerRegistry.find((e) => e.id === id);
    assert.ok(entry && entry.baseUrl.startsWith("https://"), id);
  }
});

test("multi-key: 429 on first Gemini key auto-switches to second key", async () => {
  const pool = new ProviderPool({
    env: { NEXUS_GEMINI_KEYS: "fake-a,fake-b,fake-c" }, meteringSink: silent,
  });
  const seen = [];
  const result = await pool.execute({ userId: "u", capability: "chat", maxAttempts: 6 }, async (lease) => {
    seen.push(lease.maskedKeyId);
    if (seen.length === 1) throw new PoolHttpError(429);
    return { value: "ok" };
  });
  assert.equal(result.value, "ok");
  assert.equal(result.attempts, 2);
  assert.notEqual(seen[0], seen[1]);
  const snap = pool.snapshot().providers.find((p) => p.id === "gemini");
  assert.equal(snap.keys.find((k) => k.maskedKeyId === seen[0]).health, "cooldown");
});

test("multi-key: all Gemini keys 429 -> switches provider (Groq/Cerebras)", async () => {
  const pool = new ProviderPool({
    env: {
      NEXUS_GEMINI_KEYS: "fake-a,fake-b",
      NEXUS_CEREBRAS_KEYS: "fake-cerebras",
    },
    meteringSink: silent,
  });
  const result = await pool.execute({ userId: "u", capability: "chat", maxAttempts: 6 }, async (lease) => {
    if (lease.provider === "gemini") throw new PoolHttpError(429);
    return { value: lease.provider };
  });
  assert.equal(result.value, "cerebras");
  assert.equal(result.attempts, 3);
});

test("Pollinations free image: no key, honest entry", async () => {
  assert.match(pollinationsImageUrl("a cat"), /^https:\/\/image\.pollinations\.ai\/prompt\/a%20cat\?model=flux/);
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(Buffer.from([0x89, 0x50, 0x4e, 0x47]), {
    status: 200, headers: { "content-type": "image/png" },
  });
  try {
    const result = await generateImageViaPool({
      userId: "u", input: "a cat", deadline: Date.now() + 10_000, maxAttempts: 6,
      onDispatch: () => {}, beforeDispatch: async () => {},
    });
    assert.equal(result.entry.provider, "Pollinations");
    assert.match(result.image.dataUrl, /^data:image\/png;base64,/);
  } finally {
    globalThis.fetch = original;
  }
});

test("Pollinations image follows redirect shape, sniffs JPEG bytes, returns renderable data URL", async () => {
  const original = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), redirect: init.redirect });
    // Pollinations serves JPEG even when content-type is generic.
    return new Response(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), {
      status: 200, headers: { "content-type": "application/octet-stream" },
    });
  };
  try {
    const result = await generateImageViaPool({
      userId: "u", input: "futuristic city", deadline: Date.now() + 10_000, maxAttempts: 6,
      onDispatch: () => {}, beforeDispatch: async () => {},
    });
    assert.equal(seen[0].redirect, "follow");
    assert.match(seen[0].url, /image\.pollinations\.ai\/prompt\/futuristic%20city\?model=flux/);
    assert.equal(result.image.mimeType, "image/jpeg");
    assert.match(result.image.dataUrl, /^data:image\/jpeg;base64,/);
  } finally { globalThis.fetch = original; }
});
