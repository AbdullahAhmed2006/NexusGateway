import assert from "node:assert/strict";
import test from "node:test";

// Fake keys only; no dispatch is performed in this file.
process.env.NEXUS_GEMINI_KEYS = "fake-gemini-a,fake-gemini-b";
process.env.NEXUS_GROQ_KEYS = "fake-groq-a";
delete process.env.NEXUS_OPENROUTER_KEYS;
delete process.env.NEXUS_OLLAMA_URL;
delete process.env.NEXUS_REMOTE_OLLAMA_URL;
const providers = await import("../src/lib/server/providers.ts");

test("IR-03 configured pool counts as a model only with external consent", () => {
  assert.equal(providers.poolConfigured(), true);
  assert.equal(providers.hasConfiguredModel(false), false, "pool must not bypass consent");
  assert.equal(providers.hasConfiguredModel(true), true);
  const registry = providers.getModelRegistry();
  const gemini = registry.find((entry) => entry.id === "pool-gemini");
  const openrouter = registry.find((entry) => entry.id === "pool-openrouter");
  assert.equal(gemini.active, true);
  assert.equal(gemini.environment, "external");
  assert.equal(openrouter.active, false);
});

test("IR-03 consent binding covers the pool and snapshot stays masked", () => {
  const key = providers.remoteProviderKey();
  assert.match(key, /^[0-9a-f]{64}$/);
  const snapshot = JSON.stringify(providers.poolSnapshot());
  for (const secret of ["fake-gemini-a", "fake-gemini-b", "fake-groq-a"]) {
    assert.ok(!snapshot.includes(secret), `snapshot leaked ${secret}`);
  }
  const gemini = providers.poolSnapshot().providers.find((provider) => provider.id === "gemini");
  assert.equal(gemini.keys.length, 2);
  assert.match(gemini.keys[0].maskedKeyId, /^gemini-1-[0-9a-f]{8}$/);
});

test("release readiness counts a configured pool without user consent", async () => {
  // Regression: hosted /api/ready stayed false with Gemini/Groq keys set
  // because the check used selectCodeProvider(false), which excludes the
  // external pool. Readiness is deployment-level; per-user consent above
  // still gates actual dispatch.
  assert.equal(await providers.selectCodeProvider(false, "release check"), null);
  assert.equal(await providers.modelServiceReady(), true);
});
