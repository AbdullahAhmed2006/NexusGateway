import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import {
  distillThread,
  extractExactFacts,
  hasMemoryTables,
  listOwnerFacts,
  loadThreadMemory,
  maybeDistill,
  recordTurnMemory,
  renderMemoryContext,
  reviewFact,
  setFactStatus,
} from "../src/lib/server/memory.ts";

const owner = "owner-a";
const thread = "thread-1";
const turn1 = {
  role: "user",
  requestId: "req-1",
  text: "My name is Huzaifa Amjad and the team lead is Abdullah Ahmed. "
    + "We decided SCRUM-79 must keep the Rs 149 discount exact. "
    + "The documentation deadline is 8 Jan 2027 and routing must stay under 250ms. "
    + "Dataset path is data/ml01/routing-dataset.jsonl.",
};

test("SM-02 extracts exact facts verbatim with provenance offsets", () => {
  const facts = extractExactFacts(owner, thread, turn1);
  const values = facts.map((fact) => fact.value);
  assert.ok(values.includes("SCRUM-79"));
  assert.ok(values.includes("Rs 149"));
  assert.ok(values.includes("8 Jan 2027"));
  assert.ok(values.includes("250ms"));
  assert.ok(values.includes("Huzaifa Amjad"));
  assert.ok(values.includes("data/ml01/routing-dataset.jsonl"));
  assert.ok(facts.some((fact) => fact.kind === "decision" && fact.value.includes("SCRUM-79")));
  for (const fact of facts) {
    assert.equal(turn1.text.slice(fact.startOffset, fact.endOffset), fact.value);
    assert.equal(fact.ownerId, owner);
    assert.equal(fact.threadId, thread);
    assert.equal(fact.sourceRequestId, "req-1");
    assert.equal(fact.status, "extracted");
  }
});

test("SM-02 does not invent facts or store secret-like values", () => {
  const text = "Please summarise the plan in general terms. "
    + "The password is `hunter2hunter2hunter2hunter2hunter2hunter2`.";
  const facts = extractExactFacts(owner, thread, { role: "user", text });
  for (const fact of facts) assert.ok(text.includes(fact.value), fact.value);
  assert.ok(!facts.some((fact) => fact.value.includes("SCRUM-99")));
  assert.ok(!facts.some((fact) => fact.value.includes("hunter2")));
});

test("SM-02 drops short quoted secrets from secret context", () => {
  const text = 'The password is "hunter2abc". SCRUM-79 stays exact.';
  const facts = extractExactFacts(owner, thread, { role: "user", text });
  assert.ok(!facts.some((fact) => fact.value.includes("hunter2abc")));
  assert.ok(!facts.some((fact) => fact.sourceExcerpt.includes("hunter2abc")));
  assert.ok(facts.some((fact) => fact.value === "SCRUM-79"));
});

test("SM-02 drops facts whose source excerpt has secret context", () => {
  const text = "For SCRUM-80 the api key is abc123xyz. SCRUM-81 is the memory story.";
  const facts = extractExactFacts(owner, thread, { role: "user", text });
  assert.ok(!facts.some((fact) => fact.value === "SCRUM-80"));
  assert.ok(!facts.some((fact) => fact.sourceExcerpt.includes("abc123xyz")));
  assert.ok(facts.some((fact) => fact.value === "SCRUM-81"));
});

test("SM-03 SSO filters secret context from summary, goals, decisions and questions", () => {
  const previous = {
    version: 1,
    summary: 'The password is "hunter2abc". We decided SCRUM-79 stays exact.',
    goals: ["Build memory", 'Use token "abc123xyz" to complete setup'],
    decisions: ["We decided SCRUM-79 stays exact", 'We agreed the secret is "hunter2abc"'],
    openQuestions: ["Which GPU will ML-03 use?", 'What is the bearer token "abc123xyz"?'],
    entities: ["SCRUM-79", "hunter2abc"],
    sourceFactIds: [],
    distilledTurnCount: 1,
    updatedAt: "2026-12-28T00:00:00.000Z",
  };
  const state = distillThread(previous, [
    { role: "user", text: 'I need to build memory. The password is "hunter2abc".' },
    { role: "user", text: 'We agreed the api key is "abc123xyz". Which GPU will ML-03 use?' },
  ], [], "2026-12-28T01:00:00.000Z");
  const rendered = JSON.stringify(state);
  assert.ok(!rendered.includes("hunter2abc"));
  assert.ok(!rendered.includes("abc123xyz"));
  assert.ok(state.summary.includes("SCRUM-79"));
  assert.ok(state.goals.includes("Build memory"));
  assert.ok(state.openQuestions.includes("Which GPU will ML-03 use?"));
  assert.ok(!renderMemoryContext([], state).includes("hunter2abc"));
});

test("SM-02/SM-03 table detection requires memory_facts and thread_state", async () => {
  let queryText = "";
  const sql = {
    query: async (text) => {
      queryText = text;
      return [{ present: true }];
    },
  };
  assert.equal(await hasMemoryTables(sql), true);
  assert.match(queryText, /memory_facts/);
  assert.match(queryText, /thread_state/);
});

test("SM-02 fact IDs are stable per owner/thread and differ across owners", () => {
  const first = extractExactFacts(owner, thread, turn1);
  const again = extractExactFacts(owner, thread, { ...turn1, requestId: "req-9" });
  const otherOwner = extractExactFacts("owner-b", thread, turn1);
  assert.deepEqual(
    first.map((fact) => fact.factId),
    again.map((fact) => fact.factId),
  );
  assert.notEqual(first[0].factId, otherOwner[0].factId);
});

test("SM-02 facts survive across turns in rendered context; rejected/superseded drop out", () => {
  const facts = extractExactFacts(owner, thread, turn1);
  const laterTurns = [
    turn1,
    { role: "assistant", text: "Noted, continuing with the plan." },
    { role: "user", text: "What was the exact discount and deadline again?" },
  ];
  const state = distillThread(null, laterTurns, facts, "2026-12-28T00:00:00.000Z");
  const context = renderMemoryContext(facts, state);
  assert.match(context, /Rs 149/);
  assert.match(context, /8 Jan 2027/);
  assert.match(context, /SCRUM-79/);

  const rejected = facts.map((fact) =>
    fact.value === "Rs 149" ? { ...fact, status: "rejected" } : fact);
  assert.ok(!renderMemoryContext(rejected, null).includes("number=Rs 149"));

  const corrected = [
    ...facts,
    {
      ...facts.find((fact) => fact.value === "Rs 149"),
      factId: "fact-corrected",
      value: "Rs 150",
      status: "corrected",
      supersedesFactId: facts.find((fact) => fact.value === "Rs 149").factId,
    },
  ];
  const correctedContext = renderMemoryContext(corrected, null);
  assert.ok(!correctedContext.includes("number=Rs 149"));
  assert.ok(correctedContext.includes("number=Rs 150"));
});

test("SM-03 distillation triggers only at 80% of the token budget", () => {
  const monitor = { budget: 100, estimate: (text) => text.length };
  const short = [{ role: "user", text: "x".repeat(79) }];
  const long = [{ role: "user", text: "x".repeat(80) }];
  assert.equal(maybeDistill(null, short, [], monitor).triggered, false);
  const result = maybeDistill(null, long, [], monitor, "2026-12-28T00:00:00.000Z");
  assert.equal(result.triggered, true);
  assert.equal(result.ratio, 0.8);
  assert.equal(result.state.distilledTurnCount, 1);
});

test("SM-03 SSO updates merge previous state without inventing text", () => {
  const facts = extractExactFacts(owner, thread, turn1);
  const first = distillThread(null, [
    turn1,
    { role: "user", text: "I need to build the memory foundation. Which GPU will ML-03 use?" },
  ], facts, "2026-12-28T00:00:00.000Z");
  assert.ok(first.goals.some((goal) => goal.includes("build the memory foundation")));
  assert.ok(first.openQuestions.includes("Which GPU will ML-03 use?"));
  assert.ok(first.entities.includes("SCRUM-79"));
  assert.ok(first.decisions.some((decision) => decision.includes("SCRUM-79")));

  const second = distillThread(first, [
    { role: "user", text: "We agreed the SSO summary stays extractive." },
  ], [], "2026-12-28T01:00:00.000Z");
  assert.ok(second.decisions.some((decision) => decision.includes("SCRUM-79")));
  assert.ok(second.decisions.some((decision) => decision.includes("extractive")));
  assert.ok(second.openQuestions.includes("Which GPU will ML-03 use?"));
  assert.equal(second.updatedAt, "2026-12-28T01:00:00.000Z");
});

async function memoryDatabase() {
  const pg = new PGlite();
  const migrations = new URL("../supabase/migrations/", import.meta.url);
  await pg.exec(await readFile(new URL("202612090001_nexus_workspace.sql", migrations), "utf8"));
  await pg.exec(await readFile(new URL("202612280004_memory_foundation.sql", migrations), "utf8"));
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

test("SM-02/SM-03 storage is owner-scoped and distils past the trigger", async () => {
  const pg = await memoryDatabase();
  const ownerA = randomUUID();
  const ownerB = randomUUID();
  const threadA = randomUUID();
  const requestA = randomUUID();
  await pg.query("INSERT INTO nexus.accounts (id, email) VALUES ($1, $2), ($3, $4)",
    [ownerA, "a@example.test", ownerB, "b@example.test"]);
  await pg.query("INSERT INTO nexus.threads (id, owner_id, title) VALUES ($1, $2, 'Memory')",
    [threadA, ownerA]);
  await pg.query(
    "INSERT INTO nexus.turns (owner_id, thread_id, request_id, prompt, answer, trace) VALUES ($1, $2, $3, $4, $5, '{}'::jsonb)",
    [ownerA, threadA, requestA, turn1.text, "Recorded SCRUM-79 for 8 Jan 2027."],
  );

  const monitor = { budget: 10, estimate: (text) => text.length };
  const recorded = await asOwner(pg, ownerA, (sql) => recordTurnMemory(sql, {
    ownerId: ownerA,
    threadId: threadA,
    requestId: requestA,
    prompt: turn1.text,
    answer: "Recorded SCRUM-79 for 8 Jan 2027.",
    monitor,
  }));
  assert.ok(recorded.recorded > 0);
  assert.equal(recorded.distilled, true);

  const mine = await asOwner(pg, ownerA, (sql) => loadThreadMemory(sql, ownerA, threadA));
  assert.ok(mine.facts.some((fact) => fact.value === "SCRUM-79"));
  assert.ok(mine.state.summary.includes("SCRUM-79"));

  // Another owner sees nothing and cannot change owner A's facts (SM-07 seam).
  const theirs = await asOwner(pg, ownerB, (sql) => loadThreadMemory(sql, ownerB, threadA));
  assert.deepEqual(theirs.facts, []);
  assert.equal(theirs.state, null);
  const factId = mine.facts[0].factId;
  assert.equal(
    await asOwner(pg, ownerB, (sql) => setFactStatus(sql, ownerB, factId, "approved")),
    false,
  );
  assert.equal(
    await asOwner(pg, ownerA, (sql) => setFactStatus(sql, ownerA, factId, "approved")),
    true,
  );
  const after = await asOwner(pg, ownerA, (sql) => loadThreadMemory(sql, ownerA, threadA));
  assert.equal(after.facts.find((fact) => fact.factId === factId).status, "approved");
  await pg.close();
});

test("SM-07 owner can approve, reject and correct facts with provenance", async () => {
  const pg = await memoryDatabase();
  const ownerA = randomUUID();
  const ownerB = randomUUID();
  const threadA = randomUUID();
  const requestA = randomUUID();
  await pg.query("INSERT INTO nexus.accounts (id, email) VALUES ($1, $2), ($3, $4)",
    [ownerA, "sm07-a@example.test", ownerB, "sm07-b@example.test"]);
  await pg.query("INSERT INTO nexus.threads (id, owner_id, title) VALUES ($1, $2, 'SM-07')",
    [threadA, ownerA]);
  await pg.query(
    "INSERT INTO nexus.turns (owner_id, thread_id, request_id, prompt, answer, trace) VALUES ($1, $2, $3, $4, $5, '{}'::jsonb)",
    [ownerA, threadA, requestA, turn1.text, "Recorded SCRUM-79."],
  );
  await asOwner(pg, ownerA, (sql) => recordTurnMemory(sql, {
    ownerId: ownerA, threadId: threadA, requestId: requestA,
    prompt: turn1.text, answer: "Recorded SCRUM-79.",
  }));

  const listed = await asOwner(pg, ownerA, (sql) => listOwnerFacts(sql, ownerA));
  assert.ok(listed.length > 0);
  assert.deepEqual(await asOwner(pg, ownerB, (sql) => listOwnerFacts(sql, ownerB)), []);

  const discount = listed.find((fact) => fact.value === "Rs 149");
  const date = listed.find((fact) => fact.value === "8 Jan 2027");
  const ticket = listed.find((fact) => fact.value === "SCRUM-79");
  assert.ok(discount && date && ticket);

  // Another owner cannot review owner A's facts.
  assert.deepEqual(
    await asOwner(pg, ownerB, (sql) => reviewFact(sql, ownerB, ticket.factId, "approve")),
    { ok: false, reason: "not-found" },
  );

  const approved = await asOwner(pg, ownerA, (sql) => reviewFact(sql, ownerA, ticket.factId, "approve"));
  assert.equal(approved.ok, true);
  assert.equal(approved.fact.status, "approved");

  const rejected = await asOwner(pg, ownerA, (sql) => reviewFact(sql, ownerA, date.factId, "reject"));
  assert.equal(rejected.fact.status, "rejected");
  assert.deepEqual(
    await asOwner(pg, ownerA, (sql) => reviewFact(sql, ownerA, date.factId, "approve")),
    { ok: false, reason: "terminal" },
  );

  // Secret-context and unchanged corrections are refused, nothing stored.
  assert.deepEqual(
    await asOwner(pg, ownerA, (sql) => reviewFact(sql, ownerA, discount.factId, "correct", 'password is "hunter2abc"')),
    { ok: false, reason: "invalid-value" },
  );
  assert.deepEqual(
    await asOwner(pg, ownerA, (sql) => reviewFact(sql, ownerA, discount.factId, "correct", "Rs 149")),
    { ok: false, reason: "unchanged" },
  );

  const corrected = await asOwner(pg, ownerA,
    (sql) => reviewFact(sql, ownerA, discount.factId, "correct", "Rs 199"));
  assert.equal(corrected.ok, true);
  assert.equal(corrected.fact.value, "Rs 199");
  assert.equal(corrected.fact.status, "approved");
  assert.equal(corrected.fact.supersedesFactId, discount.factId);
  assert.equal(corrected.fact.extractorVersion, "user-correction-v1");

  const after = await asOwner(pg, ownerA, (sql) => listOwnerFacts(sql, ownerA));
  assert.equal(after.find((fact) => fact.factId === discount.factId).status, "corrected");
  assert.ok(!after.some((fact) => fact.value.includes("hunter2abc")));

  // Rendered context uses the correction, not the original or rejected fact.
  const context = renderMemoryContext(after, null);
  assert.ok(context.includes("Rs 199"));
  assert.ok(!context.includes("Rs 149"));
  assert.ok(!context.includes("8 Jan 2027"));
  await pg.close();
});
