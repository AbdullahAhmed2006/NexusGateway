import assert from "node:assert/strict";
import test from "node:test";

// No pool keys configured: wiring must behave exactly as before IR-03.
for (const name of ["NEXUS_GEMINI_KEYS", "NEXUS_GROQ_KEYS", "NEXUS_OPENROUTER_KEYS", "NEXUS_OLLAMA_URL", "NEXUS_REMOTE_OLLAMA_URL"]) {
  delete process.env[name];
}
const providers = await import("../src/lib/server/providers.ts");

test("IR-03 without keys the pool is inert and consent binding is unchanged", () => {
  assert.equal(providers.poolConfigured(), false);
  assert.equal(providers.poolSnapshot().configured, false);
  assert.equal(providers.poolSnapshot().queueLength, 0);
  assert.equal(providers.hasConfiguredModel(true), false);
  assert.equal(providers.hasConfiguredModel(false), false);
  assert.equal(providers.remoteProviderKey(), null);
  const poolEntries = providers.getModelRegistry().filter((entry) => entry.id.startsWith("pool-"));
  assert.deepEqual(poolEntries.map((entry) => entry.id), ["pool-gemini", "pool-groq", "pool-cerebras", "pool-sambanova", "pool-openrouter"]);
  assert.ok(poolEntries.every((entry) => entry.environment === "external" && !entry.active && entry.status === "unconfigured"));
});
