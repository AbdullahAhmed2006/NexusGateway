import assert from "node:assert/strict";
import test from "node:test";
import {
  InMemoryUserQuota,
  PoolHttpError,
  PoolQuotaError,
  PoolQueueTimeoutError,
  PoolUnavailableError,
  ProviderPool,
  maskedKeyId,
  parseKeyList,
  providerRegistry,
} from "../src/lib/server/provider-pool.ts";

// Mock-provider tests only: every key below is a fake test value and no
// network call is made. Dispatchers are injected fakes.

const fakeEnv = (overrides = {}) => ({
  NEXUS_GEMINI_KEYS: "fake-gemini-a,fake-gemini-b,fake-gemini-c",
  ...overrides,
});
const silent = () => {};
const tick = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

test("IR-03 registry covers Gemini, Groq and OpenRouter env key lists", () => {
  assert.deepEqual(
    providerRegistry.map((entry) => [entry.id, entry.envVar]),
    [
      ["gemini", "NEXUS_GEMINI_KEYS"],
      ["groq", "NEXUS_GROQ_KEYS"],
      ["cerebras", "NEXUS_CEREBRAS_KEYS"],
      ["sambanova", "NEXUS_SAMBANOVA_KEYS"],
      ["openrouter", "NEXUS_OPENROUTER_KEYS"],
    ],
  );
  for (const entry of providerRegistry) {
    assert.ok(entry.model && entry.baseUrl.startsWith("https://"));
    assert.ok(entry.capabilities.includes("code"));
    assert.ok(entry.contextLimit > 0 && entry.defaultRpm > 0 && entry.defaultRpd > 0);
  }
  assert.deepEqual(providerRegistry.map((e) => e.model), ["gemini-3.5-flash-lite", "llama-3.3-70b-versatile", "llama-3.3-70b", "Meta-Llama-3.3-70B-Instruct", "openrouter/free"]);
  assert.deepEqual(parseKeyList(" a, b ,,a, c "), ["a", "b", "c"]);
  assert.deepEqual(parseKeyList(undefined), []);
  assert.deepEqual(parseKeyList(""), []);
});

test("IR-03 snapshot and metering expose masked ids, never key values", async () => {
  const events = [];
  const pool = new ProviderPool({
    env: fakeEnv({ NEXUS_GROQ_KEYS: "fake-groq-a" }),
    meteringSink: (event) => events.push(event),
  });
  assert.equal(pool.configured, true);
  assert.equal(pool.totalKeys, 4);
  const result = await pool.execute({ userId: "user-123" }, async () => ({
    value: "ok",
    tokens: { prompt: 3, completion: 5, total: 8 },
  }));
  assert.match(result.maskedKeyId, /^gemini-1-[0-9a-f]{8}$/);
  assert.equal(result.maskedKeyId, maskedKeyId("gemini", "fake-gemini-a", 0));
  const surfaces = JSON.stringify({ snapshot: pool.snapshot(), events, recent: pool.recentMetering() });
  for (const secret of ["fake-gemini-a", "fake-gemini-b", "fake-gemini-c", "fake-groq-a", "user-123"]) {
    assert.ok(!surfaces.includes(secret), `surface leaked ${secret}`);
  }
  assert.equal(events.length, 1);
  assert.equal(events[0].status, "ok");
  assert.deepEqual(events[0].tokens, { prompt: 3, completion: 5, total: 8 });
  const gemini = pool.snapshot().providers.find((provider) => provider.id === "gemini");
  assert.equal(gemini.keys[0].rpmUsed, 1);
  assert.equal(gemini.keys[0].rpdUsed, 1);
  assert.equal(gemini.keys[0].inFlight, 0);
  assert.equal(gemini.keys[0].health, "healthy");
});

test("IR-03 no keys configured leaves the pool inert", async () => {
  const pool = new ProviderPool({ env: {}, meteringSink: silent });
  assert.equal(pool.configured, false);
  assert.equal(pool.fingerprint(), null);
  assert.equal(pool.snapshot().configured, false);
  await assert.rejects(pool.execute({ userId: "u" }, async () => ({ value: 1 })), PoolUnavailableError);
  await assert.rejects(pool.acquire({ userId: "u" }), PoolUnavailableError);
});

test("IR-03 scheduler picks the least-loaded key", async () => {
  const pool = new ProviderPool({
    env: fakeEnv(),
    limits: { gemini: { maxInFlight: 10 } },
    meteringSink: silent,
  });
  const leases = [];
  for (let i = 0; i < 4; i++) leases.push(await pool.acquire({ userId: `u${i}` }));
  // First three spread across keys; the fourth joins a least-loaded key.
  assert.deepEqual(
    leases.slice(0, 3).map((lease) => lease.maskedKeyId),
    [maskedKeyId("gemini", "fake-gemini-a", 0), maskedKeyId("gemini", "fake-gemini-b", 1), maskedKeyId("gemini", "fake-gemini-c", 2)],
  );
  assert.equal(leases[3].maskedKeyId, leases[0].maskedKeyId);
  leases.forEach((lease) => lease.release());
});

test("IR-03 scheduling example: 3 keys busy, 4th request queues for the earliest free key", async () => {
  const pool = new ProviderPool({
    env: fakeEnv(),
    limits: { gemini: { maxInFlight: 1 } },
    meteringSink: silent,
  });
  const held = [
    await pool.acquire({ userId: "u1" }),
    await pool.acquire({ userId: "u2" }),
    await pool.acquire({ userId: "u3" }),
  ];
  let fourth = null;
  const pending = pool.acquire({ userId: "u4", timeoutMs: 1000 }).then((lease) => { fourth = lease; });
  await tick(25);
  assert.equal(fourth, null, "4th request must queue while all 3 keys are busy");
  assert.equal(pool.snapshot().queueLength, 1);
  held[1].release();
  await pending;
  assert.equal(fourth.maskedKeyId, held[1].maskedKeyId, "4th request gets the key that freed up");
  assert.equal(pool.snapshot().queueLength, 0);
  held[0].release();
  held[2].release();
  fourth.release();
});

test("IR-03 fair queue: a new user is served before a repeat user's second queued request", async () => {
  const pool = new ProviderPool({
    env: { NEXUS_GEMINI_KEYS: "fake-gemini-a" },
    limits: { gemini: { maxInFlight: 1 } },
    meteringSink: silent,
  });
  const held = await pool.acquire({ userId: "alice" });
  const order = [];
  const aliceSecond = pool.acquire({ userId: "alice", timeoutMs: 1000 })
    .then((lease) => { order.push("alice-2"); return lease; });
  const bobFirst = pool.acquire({ userId: "bob", timeoutMs: 1000 })
    .then((lease) => { order.push("bob-1"); return lease; });
  await tick(10);
  held.release();
  const bobLease = await bobFirst;
  assert.deepEqual(order, ["bob-1"]);
  bobLease.release();
  const aliceLease = await aliceSecond;
  assert.deepEqual(order, ["bob-1", "alice-2"]);
  aliceLease.release();
});

test("IR-03 queue wait times out honestly instead of hanging", async () => {
  const pool = new ProviderPool({
    env: { NEXUS_GEMINI_KEYS: "fake-gemini-a" },
    limits: { gemini: { maxInFlight: 1 } },
    meteringSink: silent,
  });
  const held = await pool.acquire({ userId: "u1" });
  await assert.rejects(pool.acquire({ userId: "u2", timeoutMs: 30 }), PoolQueueTimeoutError);
  assert.equal(pool.snapshot().queueLength, 0);
  held.release();
});

test("IR-03 RPM window limit makes a key ineligible until the window moves", async () => {
  const pool = new ProviderPool({
    env: { NEXUS_GEMINI_KEYS: "fake-gemini-a" },
    limits: { gemini: { rpm: 1, maxInFlight: 5 } },
    meteringSink: silent,
  });
  await pool.execute({ userId: "u1" }, async () => ({ value: "ok" }));
  const key = pool.snapshot().providers[0].keys[0];
  assert.equal(key.rpmUsed, 1);
  assert.equal(key.rpmLimit, 1);
  await assert.rejects(
    pool.execute({ userId: "u2", queueTimeoutMs: 30 }, async () => ({ value: "no" })),
    PoolQueueTimeoutError,
  );
});

test("IR-03 429 cools the key down and retries the next key", async () => {
  const events = [];
  const pool = new ProviderPool({ env: fakeEnv(), meteringSink: (event) => events.push(event) });
  const attempted = [];
  const result = await pool.execute({ userId: "u1" }, async (lease) => {
    attempted.push(lease.maskedKeyId);
    if (attempted.length === 1) throw new PoolHttpError(429, 60_000);
    return { value: "recovered" };
  });
  assert.equal(result.value, "recovered");
  assert.equal(result.attempts, 2);
  assert.equal(attempted.length, 2);
  assert.notEqual(attempted[0], attempted[1]);
  const cooled = pool.snapshot().providers[0].keys.find((key) => key.maskedKeyId === attempted[0]);
  assert.equal(cooled.health, "cooldown");
  assert.ok(Date.parse(cooled.cooldownUntil) > Date.now() + 50_000);
  assert.equal(cooled.lastError, "rate-limited");
  assert.deepEqual(events.map((event) => [event.status, event.httpStatus]), [["rate-limited", 429], ["ok", undefined]]);
});

test("IR-03 5xx falls back to another provider", async () => {
  const pool = new ProviderPool({
    env: fakeEnv({ NEXUS_GROQ_KEYS: "fake-groq-a" }),
    meteringSink: silent,
  });
  const attempted = [];
  const result = await pool.execute({ userId: "u1" }, async (lease) => {
    attempted.push(lease.provider);
    if (lease.provider === "gemini") throw new PoolHttpError(503);
    return { value: "groq-ok" };
  });
  assert.equal(result.value, "groq-ok");
  assert.equal(result.provider, "groq");
  assert.deepEqual(attempted, ["gemini", "groq"]);
  const geminiKey = pool.snapshot().providers[0].keys[0];
  assert.equal(geminiKey.health, "cooldown");
  assert.equal(geminiKey.lastError, "server-error");
});

test("IR-03 provider-specific 4xx falls back, dispatcher errors are not retried", async () => {
  const pool = new ProviderPool({ env: fakeEnv({ NEXUS_GROQ_KEYS: "fake-groq-a" }), meteringSink: silent });
  let calls = 0;
  const recovered = await pool.execute({ userId: "u1" }, async (lease) => {
    calls++;
    if (lease.provider === "gemini") throw new PoolHttpError(404);
    return { value: "fallback-ok" };
  });
  assert.equal(recovered.value, "fallback-ok");
  assert.equal(calls, 2);
  const format = new Error("format");
  await assert.rejects(
    pool.execute({ userId: "u1" }, async () => { calls++; throw format; }),
    (error) => error === format,
  );
  assert.equal(calls, 3);
});

test("IR-03 per-user quota is checked before pool allocation", async () => {
  const events = [];
  const pool = new ProviderPool({
    env: fakeEnv(),
    quotaChecker: new InMemoryUserQuota({ rpm: 1 }),
    meteringSink: (event) => events.push(event),
  });
  let calls = 0;
  const dispatch = async () => { calls++; return { value: "ok" }; };
  await pool.execute({ userId: "alice" }, dispatch);
  await assert.rejects(pool.execute({ userId: "alice" }, dispatch), PoolQuotaError);
  assert.equal(calls, 1, "quota-denied request must not reach a provider");
  // Another user is unaffected by alice's quota.
  await pool.execute({ userId: "bob" }, dispatch);
  assert.equal(calls, 2);
  assert.ok(events.some((event) => event.status === "quota-denied" && event.maskedKeyId === null));
});

test("IR-03 custom quota checker can deny with a reason", async () => {
  const pool = new ProviderPool({
    env: fakeEnv(),
    quotaChecker: { check: async () => ({ allowed: false, reason: "Wallet balance is empty." }) },
    meteringSink: silent,
  });
  let calls = 0;
  await assert.rejects(
    pool.execute({ userId: "u1" }, async () => { calls++; return { value: 1 }; }),
    (error) => error instanceof PoolQuotaError && error.reason === "Wallet balance is empty.",
  );
  assert.equal(calls, 0);
});

test("IR-03 fingerprint changes when keys rotate (consent binding)", () => {
  const before = new ProviderPool({ env: fakeEnv(), meteringSink: silent });
  const rotated = new ProviderPool({
    env: fakeEnv({ NEXUS_GEMINI_KEYS: "fake-gemini-a,fake-gemini-b,fake-gemini-rotated" }),
    meteringSink: silent,
  });
  const same = new ProviderPool({ env: fakeEnv(), meteringSink: silent });
  assert.equal(before.fingerprint(), same.fingerprint());
  assert.notEqual(before.fingerprint(), rotated.fingerprint());
  assert.ok(!before.fingerprint().includes("fake-gemini"));
});
