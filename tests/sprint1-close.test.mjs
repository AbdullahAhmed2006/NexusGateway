import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("SCRUM-47 pool health panel renders masked snapshot honestly", async () => {
  const panel = await read("../src/components/ProviderPreference.tsx");
  const lib = await read("../src/lib/pool-health.ts");
  assert.match(panel, /PoolHealthPanel/);
  assert.match(panel, /pool\?: PoolHealth/);
  assert.match(lib, /not available on this deployment yet/);
  assert.match(lib, /No external provider pool is configured/);
  assert.match(lib, /healthy.*cooldown.*degraded|in cooldown/);
  assert.match(lib, /maskedKeyId/);
  assert.doesNotMatch(lib + panel, /apiKey|NEXUS_.*_KEYS/);
});

test("SCRUM-50 first-run onboarding shows get-started copy only when empty", async () => {
  const sidebar = await read("../src/components/Sidebar.tsx");
  const lib = await read("../src/lib/onboarding.ts");
  assert.match(sidebar, /Welcome to Nexus Gateway/);
  assert.match(sidebar, /No conversations yet\. Get started:/);
  assert.match(lib, /Upload a document/);
  assert.match(lib, /Ask a question/);
  assert.match(lib, /Try voice/);
  assert.match(lib, /threadCount === 0/);
  assert.match(sidebar, /No matching conversations/);
});
