import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { generateCode } from "../src/lib/server/providers.ts";
import {
  calibrationTokensPerChar,
  checkTokenBudgetBlock,
  evaluateTokenBudgetBlock,
  purgeExpiredUsageEvents,
  usageRetentionDays,
  createCalibratedTokenMonitor,
  dailyTokenBudget,
  defaultDailyTokenBudget,
  hasUsageTable,
  parseOllamaUsage,
  readCalibratedTokenMonitor,
  readTokenUsage,
  recordUsageEvents,
} from "../src/lib/server/token-usage.ts";
import { defaultTokenBudget, defaultTokenMonitor, maybeDistill } from "../src/lib/server/memory.ts";

test("SM-04 parseOllamaUsage accepts only whole measured counts", () => {
  assert.deepEqual(
    parseOllamaUsage({ done: true, prompt_eval_count: 120, eval_count: 30 }),
    { inputTokens: 120, outputTokens: 30, totalTokens: 150, source: "ollama", measured: true },
  );
  assert.equal(parseOllamaUsage({ done: true }), null);
  assert.equal(parseOllamaUsage({ prompt_eval_count: 120 }), null);
  assert.equal(parseOllamaUsage({ prompt_eval_count: -1, eval_count: 30 }), null);
  assert.equal(parseOllamaUsage({ prompt_eval_count: 1.5, eval_count: 30 }), null);
  assert.equal(parseOllamaUsage({ prompt_eval_count: "120", eval_count: 30 }), null);
  assert.equal(parseOllamaUsage(null), null);
});

test("SM-04 daily budget defaults to 200k and is env-configurable", () => {
  assert.equal(defaultDailyTokenBudget, 200_000);
  assert.equal(dailyTokenBudget({}), 200_000);
  assert.equal(dailyTokenBudget({ NEXUS_DAILY_TOKEN_BUDGET: "50000" }), 50_000);
  assert.equal(dailyTokenBudget({ NEXUS_DAILY_TOKEN_BUDGET: "0" }), 200_000);
  assert.equal(dailyTokenBudget({ NEXUS_DAILY_TOKEN_BUDGET: "lots" }), 200_000);
});

const adapter = {
  entry: {
    id: "ollama-on-premises", version: "test", provider: "Ollama", model: "gemma4:e4b",
    intents: ["code"], status: "active", environment: "on-premises", active: true,
    inputCharacters: 3500, outputProtocol: "NDJSON", billing: "Owner-operated",
    reviewedAt: "2026-12-28", kind: "model",
  },
  base: new URL("http://127.0.0.1:11434/"),
  digest: "test",
};

function ndjsonResponse(frames) {
  return new Response(frames.map((frame) => JSON.stringify(frame)).join("\n") + "\n", {
    status: 200,
    headers: { "Content-Type": "application/x-ndjson" },
  });
}

async function withFetch(response, work) {
  const original = globalThis.fetch;
  globalThis.fetch = async () => response;
  try {
    return await work();
  } finally {
    globalThis.fetch = original;
  }
}

test("SM-04 generateCode reports measured usage once from the final frame", async () => {
  const content = JSON.stringify({ summary: "ok", language: "js", code: "1" });
  const seen = [];
  let dispatched = 0;
  const output = await withFetch(ndjsonResponse([
    { message: { content }, done: false },
    { done: true, prompt_eval_count: 90, eval_count: 12 },
  ]), () => generateCode(adapter, "write code", false, Date.now() + 10_000,
    () => { dispatched += 1; }, (usage) => seen.push(usage)));
  assert.equal(output.code, "1");
  assert.equal(dispatched, 1);
  assert.deepEqual(seen, [{
    inputTokens: 90, outputTokens: 12, totalTokens: 102, source: "ollama", measured: true,
  }]);
});

test("SM-04 usage is captured even when the output needs format repair", async () => {
  const seen = [];
  await assert.rejects(
    withFetch(ndjsonResponse([
      { message: { content: "not json" }, done: false },
      { done: true, prompt_eval_count: 50, eval_count: 5 },
    ]), () => generateCode(adapter, "write code", false, Date.now() + 10_000,
      () => {}, (usage) => seen.push(usage))),
  );
  assert.equal(seen.length, 1);
  assert.equal(seen[0].totalTokens, 55);
});

test("SM-04 missing counts report no usage and do not fail the answer", async () => {
  const content = JSON.stringify({ summary: "ok", language: "js", code: "2" });
  const seen = [];
  const output = await withFetch(ndjsonResponse([
    { message: { content }, done: false },
    { done: true },
  ]), () => generateCode(adapter, "write code", false, Date.now() + 10_000,
    () => {}, (usage) => seen.push(usage)));
  assert.equal(output.code, "2");
  assert.deepEqual(seen, []);
});

async function usageDatabase(withMigration = true) {
  const pg = new PGlite();
  const migrations = new URL("../supabase/migrations/", import.meta.url);
  await pg.exec(await readFile(new URL("202612090001_nexus_workspace.sql", migrations), "utf8"));
  if (withMigration) {
    await pg.exec(await readFile(new URL("202612280007_token_usage.sql", migrations), "utf8"));
    await pg.exec(await readFile(new URL("202612290008_usage_retention.sql", migrations), "utf8"));
  }
  return pg;
}

function asOwner(pg, ownerId, work) {
  return pg.transaction(async (tx) => {
    await tx.query("SET LOCAL ROLE nexus_owner");
    await tx.query("SELECT set_config('nexus.owner_id', $1, true)", [ownerId]);
    return work({
      query: async (text, params) => (await tx.query(text, params)).rows,
    });
  });
}

function event(attemptIndex, overrides = {}) {
  return {
    attemptIndex,
    providerProfileId: "ollama-on-premises",
    provider: "Ollama",
    model: "gemma4:e4b",
    environment: "on-premises",
    repair: attemptIndex > 0,
    outcome: "complete",
    usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120, source: "ollama", measured: true },
    inputChars: 400,
    ...overrides,
  };
}

test("SM-04 events persist idempotently and stay owner-scoped", async () => {
  const pg = await usageDatabase();
  const ownerA = randomUUID();
  const ownerB = randomUUID();
  const threadA = randomUUID();
  const requestA = randomUUID();
  await pg.query("INSERT INTO nexus.accounts (id, email) VALUES ($1, $2), ($3, $4)",
    [ownerA, "a@example.test", ownerB, "b@example.test"]);
  await pg.query("INSERT INTO nexus.threads (id, owner_id, title) VALUES ($1, $2, 'Usage')",
    [threadA, ownerA]);

  const events = [
    event(0, { outcome: "failed", usage: null }),
    event(1),
  ];
  const inserted = await asOwner(pg, ownerA, (sql) =>
    recordUsageEvents(sql, ownerA, threadA, requestA, events));
  assert.equal(inserted, 2);

  // Replay of the same request must not double-count.
  const replayed = await asOwner(pg, ownerA, (sql) =>
    recordUsageEvents(sql, ownerA, threadA, requestA, events));
  assert.equal(replayed, 0);

  const mine = await asOwner(pg, ownerA, (sql) => sql.query(
    "SELECT attempt_index, outcome, input_tokens, output_tokens, source FROM nexus.model_usage_events ORDER BY attempt_index",
  ));
  assert.equal(mine.length, 2);
  assert.equal(mine[0].outcome, "failed");
  assert.equal(mine[0].input_tokens, null);
  assert.equal(mine[0].source, null);
  assert.equal(Number(mine[1].input_tokens), 100);
  assert.equal(Number(mine[1].output_tokens), 20);

  const theirs = await asOwner(pg, ownerB, (sql) => sql.query(
    "SELECT id FROM nexus.model_usage_events",
  ));
  assert.deepEqual(theirs, []);
});

test("SM-04 capture is a graceful no-op before the hosted migration", async () => {
  const pg = await usageDatabase(false);
  const owner = randomUUID();
  const sql = { query: async (text, params) => (await pg.query(text, params)).rows };
  assert.equal(await hasUsageTable(sql), false);
  const inserted = await recordUsageEvents(sql, owner, randomUUID(), randomUUID(), [event(0)]);
  assert.equal(inserted, 0);
});

test("SM-04 Slice 2 readTokenUsage aggregates measured only, unknown separate", async () => {
  const pg = await usageDatabase();
  const ownerA = randomUUID();
  const ownerB = randomUUID();
  const threadA = randomUUID();
  await pg.query("INSERT INTO nexus.accounts (id, email) VALUES ($1, $2), ($3, $4)",
    [ownerA, "a2@example.test", ownerB, "b2@example.test"]);
  await pg.query("INSERT INTO nexus.threads (id, owner_id, title) VALUES ($1, $2, 'Usage2')",
    [threadA, ownerA]);
  await asOwner(pg, ownerA, (sql) => recordUsageEvents(sql, ownerA, threadA, randomUUID(), [
    event(0),
    event(1, { outcome: "failed", usage: null }),
    event(2, { usage: { inputTokens: 300, outputTokens: 60, totalTokens: 360, source: "ollama", measured: true } }),
  ]));
  const summary = await asOwner(pg, ownerA, (sql) => readTokenUsage(sql, ownerA, {}));
  assert.equal(summary.available, true);
  assert.equal(summary.windowHours, 24);
  assert.equal(summary.inputTokens, 400);
  assert.equal(summary.outputTokens, 80);
  assert.equal(summary.totalTokens, 480);
  assert.equal(summary.measuredDispatches, 2);
  assert.equal(summary.unknownDispatches, 1);
  assert.equal(summary.budgetTokens, 200_000);
  assert.equal(summary.warning, false);
  assert.equal(summary.byModel.length, 1);
  assert.equal(summary.byModel[0].providerProfile, "ollama-on-premises");
  assert.equal(summary.byModel[0].model, "gemma4:e4b");
  assert.equal(summary.byModel[0].totalTokens, 480);

  const theirs = await asOwner(pg, ownerB, (sql) => readTokenUsage(sql, ownerB, {}));
  assert.equal(theirs.available, true);
  assert.equal(theirs.totalTokens, 0);
  assert.deepEqual(theirs.byModel, []);

  const warned = await asOwner(pg, ownerA, (sql) =>
    readTokenUsage(sql, ownerA, { NEXUS_DAILY_TOKEN_BUDGET: "500" }));
  assert.equal(warned.ratio, 480 / 500);
  assert.equal(warned.warning, true);
});

test("SM-04 Slice 2 readTokenUsage is unavailable, not fake zero, before migration", async () => {
  const pg = await usageDatabase(false);
  const sql = { query: async (text, params) => (await pg.query(text, params)).rows };
  const summary = await readTokenUsage(sql, randomUUID(), {});
  assert.equal(summary.available, false);
  assert.equal(summary.totalTokens, null);
  assert.equal(summary.inputTokens, null);
  assert.equal(summary.measuredDispatches, null);
  assert.equal(summary.unknownDispatches, null);
  assert.equal(summary.ratio, null);
  assert.equal(summary.warning, false);
  assert.deepEqual(summary.byModel, []);
});

test("SM-04 Slice 4 calibration needs enough measured data in a sane range", () => {
  assert.equal(calibrationTokensPerChar(
    { measuredDispatches: 5, inputTokens: 1000, inputChars: 2000 }), 0.5);
  // Too few dispatches, too few chars, or an implausible ratio: no calibration.
  assert.equal(calibrationTokensPerChar(
    { measuredDispatches: 4, inputTokens: 1000, inputChars: 2000 }), null);
  assert.equal(calibrationTokensPerChar(
    { measuredDispatches: 9, inputTokens: 100, inputChars: 999 }), null);
  assert.equal(calibrationTokensPerChar(
    { measuredDispatches: 9, inputTokens: 10, inputChars: 2000 }), null);
  assert.equal(calibrationTokensPerChar(
    { measuredDispatches: 9, inputTokens: 5000, inputChars: 2000 }), null);
  assert.equal(calibrationTokensPerChar(
    { measuredDispatches: 0, inputTokens: 0, inputChars: 0 }), null);
});

test("SM-04 Slice 4 calibrated monitor keeps the interface and falls back honestly", () => {
  const calibrated = createCalibratedTokenMonitor({ tokensPerChar: 0.5 });
  assert.equal(calibrated.budget, defaultTokenBudget);
  assert.equal(calibrated.estimate("x".repeat(100)), 50);
  assert.equal(calibrated.estimate(""), 0);

  // No measured ratio: the exact default chars/4 monitor, not a guess.
  assert.equal(createCalibratedTokenMonitor({ tokensPerChar: null }), defaultTokenMonitor);
  assert.equal(createCalibratedTokenMonitor({ tokensPerChar: 5 }), defaultTokenMonitor);
  const customBudget = createCalibratedTokenMonitor({ budget: 1000, tokensPerChar: null });
  assert.equal(customBudget.budget, 1000);
  assert.equal(customBudget.estimate("x".repeat(100)), 25);
});

test("SM-04 Slice 4 calibrated estimate drives the 80% distillation trigger", () => {
  const turns = [{ role: "user", text: "word ".repeat(3000), requestId: "r1" }];
  // chars/4: 15000/4 = 3750 of 8000, below the trigger.
  assert.equal(maybeDistill(null, turns, []).triggered, false);
  // Calibrated at 0.5 tokens/char: 7500 of 8000, past 80%.
  const calibrated = createCalibratedTokenMonitor({ tokensPerChar: 0.5 });
  const result = maybeDistill(null, turns, [], calibrated);
  assert.equal(result.estimatedTokens, 7500);
  assert.equal(result.triggered, true);
});

test("SM-04 Slice 4 monitor calibrates from measured events, owner-scoped", async () => {
  const pg = await usageDatabase();
  const ownerA = randomUUID();
  const ownerB = randomUUID();
  const threadA = randomUUID();
  await pg.query("INSERT INTO nexus.accounts (id, email) VALUES ($1, $2), ($3, $4)",
    [ownerA, "a@example.test", ownerB, "b@example.test"]);
  await pg.query("INSERT INTO nexus.threads (id, owner_id, title) VALUES ($1, $2, 'Usage')",
    [threadA, ownerA]);

  // Thin data first: honest chars/4 fallback.
  const thin = await asOwner(pg, ownerA, (sql) => readCalibratedTokenMonitor(sql, ownerA));
  assert.equal(thin, defaultTokenMonitor);

  // 5 measured dispatches, 200 input tokens per 400 chars = 0.5 tokens/char.
  for (let index = 0; index < 5; index++) {
    const measured = event(0, {
      usage: { inputTokens: 200, outputTokens: 20, totalTokens: 220, source: "ollama", measured: true },
    });
    await asOwner(pg, ownerA, (sql) =>
      recordUsageEvents(sql, ownerA, threadA, randomUUID(), [measured]));
  }
  const calibrated = await asOwner(pg, ownerA, (sql) => readCalibratedTokenMonitor(sql, ownerA));
  assert.equal(calibrated.budget, defaultTokenBudget);
  assert.equal(calibrated.estimate("x".repeat(100)), 50);

  // Another owner has no measured data and keeps the fallback.
  const theirs = await asOwner(pg, ownerB, (sql) => readCalibratedTokenMonitor(sql, ownerB));
  assert.equal(theirs, defaultTokenMonitor);
});

test("SM-04 Slice 4 monitor is the default before the hosted migration", async () => {
  const pg = await usageDatabase(false);
  const sql = { query: async (text, params) => (await pg.query(text, params)).rows };
  assert.equal(await readCalibratedTokenMonitor(sql, randomUUID()), defaultTokenMonitor);
});

test("SM-04 Slice 5 block triggers only at 100% of measured budget", () => {
  const summary = (ratio, available = true) => ({
    available, windowHours: 24,
    inputTokens: available ? 400 : null, outputTokens: available ? 80 : null,
    totalTokens: available ? 480 : null,
    measuredDispatches: available ? 2 : null, unknownDispatches: available ? 1 : null,
    budgetTokens: 480, ratio, warning: ratio !== null && ratio >= 0.8, byModel: [],
  });
  assert.equal(evaluateTokenBudgetBlock(summary(0.99)).blocked, false);
  const atLimit = evaluateTokenBudgetBlock(summary(1));
  assert.equal(atLimit.blocked, true);
  assert.match(atLimit.message, /daily token budget has been reached/);
  assert.match(atLimit.message, /documents and memory remain available/);
  assert.equal(evaluateTokenBudgetBlock(summary(1.5)).blocked, true);
  // Unavailable usage (migration absent) never blocks.
  assert.equal(evaluateTokenBudgetBlock(summary(null, false)).blocked, false);
});

test("SM-04 Slice 5 check blocks over-budget owner, graceful before migration", async () => {
  const pg = await usageDatabase();
  const owner = randomUUID();
  const thread = randomUUID();
  await pg.query("INSERT INTO nexus.accounts (id, email) VALUES ($1, $2)",
    [owner, "block@example.test"]);
  await pg.query("INSERT INTO nexus.threads (id, owner_id, title) VALUES ($1, $2, 'Block')",
    [thread, owner]);
  await asOwner(pg, owner, (sql) => recordUsageEvents(sql, owner, thread, randomUUID(), [
    event(0), // 120 measured tokens
  ]));
  const under = await asOwner(pg, owner, (sql) =>
    checkTokenBudgetBlock(sql, owner, { NEXUS_DAILY_TOKEN_BUDGET: "200" }));
  assert.equal(under.blocked, false);
  const over = await asOwner(pg, owner, (sql) =>
    checkTokenBudgetBlock(sql, owner, { NEXUS_DAILY_TOKEN_BUDGET: "120" }));
  assert.equal(over.blocked, true);
  assert.equal(over.totalTokens, 120);

  const bare = await usageDatabase(false);
  const sql = { query: async (text, params) => (await bare.query(text, params)).rows };
  const unavailable = await checkTokenBudgetBlock(sql, randomUUID(), {});
  assert.equal(unavailable.blocked, false);
  assert.equal(unavailable.available, false);
});

test("SM-04 Slice 5 purge deletes only own events older than 90 days", async () => {
  assert.equal(usageRetentionDays, 90);
  const pg = await usageDatabase();
  const ownerA = randomUUID();
  const ownerB = randomUUID();
  const threadA = randomUUID();
  const threadB = randomUUID();
  await pg.query("INSERT INTO nexus.accounts (id, email) VALUES ($1, $2), ($3, $4)",
    [ownerA, "purge-a@example.test", ownerB, "purge-b@example.test"]);
  await pg.query("INSERT INTO nexus.threads (id, owner_id, title) VALUES ($1, $2, 'A'), ($3, $4, 'B')",
    [threadA, ownerA, threadB, ownerB]);
  // Owner A: one old, one recent. Owner B: one old (must survive A's purge).
  await asOwner(pg, ownerA, (sql) => recordUsageEvents(sql, ownerA, threadA, randomUUID(), [event(0)]));
  await asOwner(pg, ownerA, (sql) => recordUsageEvents(sql, ownerA, threadA, randomUUID(), [event(0)]));
  await asOwner(pg, ownerB, (sql) => recordUsageEvents(sql, ownerB, threadB, randomUUID(), [event(0)]));
  await pg.query(
    "UPDATE nexus.model_usage_events SET created_at = now() - interval '91 days' WHERE id = (SELECT min(id) FROM nexus.model_usage_events WHERE owner_id = $1)",
    [ownerA]);
  await pg.query(
    "UPDATE nexus.model_usage_events SET created_at = now() - interval '120 days' WHERE owner_id = $1",
    [ownerB]);

  const deleted = await asOwner(pg, ownerA, (sql) => purgeExpiredUsageEvents(sql, ownerA));
  assert.equal(deleted, 1);
  const remainingA = await asOwner(pg, ownerA, (sql) => sql.query(
    "SELECT id FROM nexus.model_usage_events"));
  assert.equal(remainingA.length, 1);
  const remainingB = await asOwner(pg, ownerB, (sql) => sql.query(
    "SELECT id FROM nexus.model_usage_events"));
  assert.equal(remainingB.length, 1);

  // Idempotent second run, and graceful no-op before the migration.
  assert.equal(await asOwner(pg, ownerA, (sql) => purgeExpiredUsageEvents(sql, ownerA)), 0);
  const bare = await usageDatabase(false);
  const sql = { query: async (text, params) => (await bare.query(text, params)).rows };
  assert.equal(await purgeExpiredUsageEvents(sql, randomUUID()), 0);
});
