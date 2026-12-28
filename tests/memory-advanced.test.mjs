import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import {
  buildMigrationPackage,
  createCheckpoint,
  deleteCheckpoint,
  detectFactConflicts,
  extractExactFacts,
  factKey,
  hasCheckpointTable,
  importMigrationPackage,
  listCheckpoints,
  listFactConflicts,
  listOwnerFacts,
  loadThreadMemory,
  migrateThreadContext,
  recordTurnMemory,
  renderMemoryContext,
  resolveFactConflict,
  restoreCheckpoint,
  reviewFact,
  validateMigrationPackage,
} from "../src/lib/server/memory.ts";

async function memoryDatabase() {
  const pg = new PGlite();
  const migrations = new URL("../supabase/migrations/", import.meta.url);
  await pg.exec(await readFile(new URL("202612090001_nexus_workspace.sql", migrations), "utf8"));
  await pg.exec(await readFile(new URL("202612280004_memory_foundation.sql", migrations), "utf8"));
  await pg.exec(await readFile(new URL("202612280005_memory_checkpoints.sql", migrations), "utf8"));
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

async function seed(pg, email = "adv@example.test") {
  const ownerId = randomUUID();
  const threadId = randomUUID();
  await pg.query("INSERT INTO nexus.accounts (id, email) VALUES ($1, $2)", [ownerId, email]);
  await pg.query("INSERT INTO nexus.threads (id, owner_id, title) VALUES ($1, $2, 'Advanced memory')",
    [threadId, ownerId]);
  return { ownerId, threadId };
}

async function record(pg, ownerId, threadId, prompt, answer = "Noted.") {
  const requestId = randomUUID();
  await pg.query(
    "INSERT INTO nexus.turns (owner_id, thread_id, request_id, prompt, answer, trace) VALUES ($1, $2, $3, $4, $5, '{}'::jsonb)",
    [ownerId, threadId, requestId, prompt, answer],
  );
  return asOwner(pg, ownerId, (sql) => recordTurnMemory(sql, {
    ownerId, threadId, requestId, prompt, answer,
    monitor: { budget: 10, estimate: (text) => text.length },
  }));
}

test("SM-09 fact keys come from the label in the source sentence", () => {
  const facts = extractExactFacts("o", "t", {
    role: "user",
    text: "The documentation deadline is 8 Jan 2027. My name is Huzaifa Amjad. "
      + "Routing must stay under 250ms and SCRUM-79 is the story.",
  });
  const byValue = Object.fromEntries(facts.map((fact) => [fact.value, fact]));
  assert.equal(factKey(byValue["8 Jan 2027"]), "deadline");
  assert.equal(factKey(byValue["Huzaifa Amjad"]), "name");
  assert.equal(factKey(byValue["250ms"]), null);
  // Unlabelled facts of the same kind never conflict with each other.
  const more = extractExactFacts("o", "t", {
    role: "user", text: "Routing must stay under 500ms.",
  });
  assert.deepEqual(detectFactConflicts([...facts, ...more]), []);
});

test("SM-09 new fact contradicting an approved fact surfaces and resolves by supersede", async () => {
  const pg = await memoryDatabase();
  const { ownerId, threadId } = await seed(pg, "sm09@example.test");
  const other = await seed(pg, "sm09-other@example.test");

  await record(pg, ownerId, threadId, "The documentation deadline is 8 Jan 2027.");
  const first = await asOwner(pg, ownerId, (sql) => listOwnerFacts(sql, ownerId));
  const original = first.find((fact) => fact.value === "8 Jan 2027");
  await asOwner(pg, ownerId, (sql) => reviewFact(sql, ownerId, original.factId, "approve"));

  const recorded = await record(pg, ownerId, threadId, "The deadline is 10 Jan 2027.");
  assert.equal(recorded.conflicts.length, 1);
  assert.equal(recorded.conflicts[0].key, "deadline");
  assert.equal(recorded.conflicts[0].existing.value, "8 Jan 2027");
  assert.equal(recorded.conflicts[0].incoming.value, "10 Jan 2027");

  // Another owner sees no conflicts and cannot resolve this one.
  assert.deepEqual(await asOwner(pg, other.ownerId,
    (sql) => listFactConflicts(sql, other.ownerId)), []);
  const conflict = recorded.conflicts[0];
  assert.deepEqual(await asOwner(pg, other.ownerId, (sql) => resolveFactConflict(
    sql, other.ownerId, conflict.existing.factId, conflict.incoming.factId, "accept-incoming",
  )), { ok: false, reason: "not-found" });

  const resolved = await asOwner(pg, ownerId, (sql) => resolveFactConflict(
    sql, ownerId, conflict.existing.factId, conflict.incoming.factId, "accept-incoming",
  ));
  assert.equal(resolved.ok, true);
  assert.equal(resolved.fact.value, "10 Jan 2027");
  assert.equal(resolved.fact.status, "approved");
  assert.equal(resolved.fact.supersedesFactId, original.factId);
  assert.deepEqual(await asOwner(pg, ownerId,
    (sql) => listFactConflicts(sql, ownerId, threadId)), []);

  const after = await asOwner(pg, ownerId, (sql) => loadThreadMemory(sql, ownerId, threadId));
  assert.equal(after.facts.find((fact) => fact.factId === original.factId).status, "corrected");
  const context = renderMemoryContext(after.facts, null);
  assert.ok(context.includes("10 Jan 2027"));
  assert.ok(!context.includes("date=8 Jan 2027"));
  await pg.close();
});

test("SM-09 keep-existing approves the existing fact and rejects the incoming one", async () => {
  const pg = await memoryDatabase();
  const { ownerId, threadId } = await seed(pg, "sm09-keep@example.test");
  await record(pg, ownerId, threadId, "The budget is Rs 5000.");
  const recorded = await record(pg, ownerId, threadId, "The budget is Rs 6000.");
  assert.equal(recorded.conflicts.length, 1);
  const conflict = recorded.conflicts[0];
  const resolved = await asOwner(pg, ownerId, (sql) => resolveFactConflict(
    sql, ownerId, conflict.existing.factId, conflict.incoming.factId, "keep-existing",
  ));
  assert.equal(resolved.ok, true);
  assert.equal(resolved.fact.value, "Rs 5000");
  assert.equal(resolved.fact.status, "approved");
  const facts = await asOwner(pg, ownerId, (sql) => listOwnerFacts(sql, ownerId));
  assert.equal(facts.find((fact) => fact.value === "Rs 6000").status, "rejected");
  assert.deepEqual(await asOwner(pg, ownerId, (sql) => listFactConflicts(sql, ownerId)), []);
  // Resolving again is terminal, not a silent overwrite.
  assert.deepEqual(await asOwner(pg, ownerId, (sql) => resolveFactConflict(
    sql, ownerId, conflict.existing.factId, conflict.incoming.factId, "keep-existing",
  )), { ok: false, reason: "terminal" });
  await pg.close();
});

test("SM-08 checkpoint create/list/restore rewinds facts and SSO, owner-scoped", async () => {
  const pg = await memoryDatabase();
  const { ownerId, threadId } = await seed(pg, "sm08@example.test");
  const other = await seed(pg, "sm08-other@example.test");
  assert.equal(await asOwner(pg, ownerId, (sql) => hasCheckpointTable(sql)), true);

  await record(pg, ownerId, threadId,
    "We decided SCRUM-79 must keep the Rs 149 discount exact. The deadline is 8 Jan 2027.");
  const checkpoint = await asOwner(pg, ownerId,
    (sql) => createCheckpoint(sql, ownerId, threadId, "Before deadline move"));
  assert.ok(checkpoint.checkpointId);
  assert.equal(checkpoint.label, "Before deadline move");
  assert.ok(checkpoint.factCount > 0);
  assert.equal(checkpoint.hasState, true);

  // Move memory on, then restore the snapshot.
  await record(pg, ownerId, threadId, "The deadline is 10 Jan 2027. Budget is Rs 6000.");
  const moved = await asOwner(pg, ownerId, (sql) => loadThreadMemory(sql, ownerId, threadId));
  assert.ok(moved.facts.some((fact) => fact.value === "10 Jan 2027"));

  const listed = await asOwner(pg, ownerId, (sql) => listCheckpoints(sql, ownerId, threadId));
  assert.equal(listed.length, 1);
  assert.deepEqual(await asOwner(pg, other.ownerId,
    (sql) => listCheckpoints(sql, other.ownerId)), []);
  assert.equal(await asOwner(pg, other.ownerId,
    (sql) => restoreCheckpoint(sql, other.ownerId, checkpoint.checkpointId)), null);
  assert.equal(await asOwner(pg, ownerId,
    (sql) => createCheckpoint(sql, ownerId, other.threadId, "nope")), null);

  const restored = await asOwner(pg, ownerId,
    (sql) => restoreCheckpoint(sql, ownerId, checkpoint.checkpointId));
  assert.equal(restored.threadId, threadId);
  assert.equal(restored.restoredFacts, checkpoint.factCount);
  assert.equal(restored.restoredState, true);
  const after = await asOwner(pg, ownerId, (sql) => loadThreadMemory(sql, ownerId, threadId));
  assert.ok(after.facts.some((fact) => fact.value === "8 Jan 2027"));
  assert.ok(!after.facts.some((fact) => fact.value === "10 Jan 2027"));
  assert.ok(!after.facts.some((fact) => fact.value === "Rs 6000"));
  assert.ok(after.state.summary.includes("SCRUM-79"));

  assert.equal(await asOwner(pg, ownerId,
    (sql) => deleteCheckpoint(sql, ownerId, checkpoint.checkpointId)), true);
  assert.deepEqual(await asOwner(pg, ownerId, (sql) => listCheckpoints(sql, ownerId)), []);
  await pg.close();
});

test("SM-05 export carries SSO + approved facts only, with checksum and provenance", async () => {
  const pg = await memoryDatabase();
  const { ownerId, threadId } = await seed(pg, "sm05@example.test");
  await record(pg, ownerId, threadId,
    "We decided SCRUM-79 must keep the Rs 149 discount exact. The deadline is 8 Jan 2027.");
  const facts = await asOwner(pg, ownerId, (sql) => listOwnerFacts(sql, ownerId));
  const discount = facts.find((fact) => fact.value === "Rs 149");
  const deadline = facts.find((fact) => fact.value === "8 Jan 2027");
  await asOwner(pg, ownerId, (sql) => reviewFact(sql, ownerId, discount.factId, "approve"));
  await asOwner(pg, ownerId, (sql) => reviewFact(sql, ownerId, deadline.factId, "reject"));

  const pkg = await asOwner(pg, ownerId,
    (sql) => buildMigrationPackage(sql, ownerId, threadId, "target-model-x"));
  assert.equal(pkg.kind, "nexus-context-migration");
  assert.equal(pkg.targetModel, "target-model-x");
  assert.equal(pkg.source.threadId, threadId);
  assert.ok(pkg.state.summary.includes("SCRUM-79"));
  assert.deepEqual(pkg.facts.map((fact) => fact.value), ["Rs 149"]);
  assert.equal(pkg.provenance.approvedFactCount, 1);
  assert.ok(!JSON.stringify(pkg).includes(ownerId));
  assert.equal(validateMigrationPackage(pkg).ok, true);

  const tampered = { ...pkg, facts: [{ ...pkg.facts[0], value: "Rs 1" }] };
  assert.equal(validateMigrationPackage(tampered).ok, false);
  assert.equal(await asOwner(pg, ownerId,
    (sql) => buildMigrationPackage(sql, ownerId, randomUUID())), null);
  await pg.close();
});

test("SM-05 import/migrate creates a new thread with approved facts, SSO and provenance", async () => {
  const pg = await memoryDatabase();
  const { ownerId, threadId } = await seed(pg, "sm05-import@example.test");
  await record(pg, ownerId, threadId,
    "We decided SCRUM-79 must keep the Rs 149 discount exact. The deadline is 8 Jan 2027.");
  const facts = await asOwner(pg, ownerId, (sql) => listOwnerFacts(sql, ownerId));
  for (const value of ["Rs 149", "8 Jan 2027"]) {
    const fact = facts.find((item) => item.value === value);
    await asOwner(pg, ownerId, (sql) => reviewFact(sql, ownerId, fact.factId, "approve"));
  }

  const migrated = await asOwner(pg, ownerId,
    (sql) => migrateThreadContext(sql, ownerId, threadId, "target-model-x"));
  assert.equal(migrated.ok, true);
  assert.notEqual(migrated.threadId, threadId);
  assert.equal(migrated.targetModel, "target-model-x");
  assert.equal(migrated.importedFacts, 2);
  assert.equal(migrated.restoredState, true);
  assert.deepEqual(migrated.conflicts, []);
  assert.equal(migrated.provenance.sourceThreadId, threadId);

  const imported = await asOwner(pg, ownerId,
    (sql) => loadThreadMemory(sql, ownerId, migrated.threadId));
  assert.deepEqual(
    imported.facts.map((fact) => fact.value).sort(),
    ["8 Jan 2027", "Rs 149"],
  );
  assert.ok(imported.facts.every((fact) =>
    fact.status === "approved" && fact.extractorVersion === "context-migration-v1"));
  assert.ok(imported.state.summary.includes("SCRUM-79"));
  // SSO source fact ids were remapped to the new thread's fact ids.
  const importedIds = new Set(imported.facts.map((fact) => fact.factId));
  assert.ok(imported.state.sourceFactIds.every((id) => importedIds.has(id)));
  const context = renderMemoryContext(imported.facts, imported.state);
  assert.ok(context.includes("Rs 149") && context.includes("8 Jan 2027"));

  // A tampered or secret-bearing package is refused, creating nothing.
  const pkg = await asOwner(pg, ownerId,
    (sql) => buildMigrationPackage(sql, ownerId, threadId, null));
  const refused = await asOwner(pg, ownerId, (sql) => importMigrationPackage(
    sql, ownerId, { ...pkg, checksum: "0".repeat(64) },
  ));
  assert.equal(refused.ok, false);
  await pg.close();
});
