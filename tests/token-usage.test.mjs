import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { generateCode } from "../src/lib/server/providers.ts";
import {
  dailyTokenBudget,
  defaultDailyTokenBudget,
  hasUsageTable,
  parseOllamaUsage,
  readTokenUsage,
  recordUsageEvents,
} from "../src/lib/server/token-usage.ts";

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
