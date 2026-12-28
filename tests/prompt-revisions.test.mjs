import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { revisionDepth, revisionLabel } from "../src/lib/prompt-revisions.ts";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const turn = (request_id, revisionOf) => ({
  request_id, prompt: "p", answer: "a", created_at: "2026-12-28T00:00:00Z",
  trace: { version: "1", manual: null, steps: [], ...(revisionOf ? { revisionOf } : {}) },
});

test("SCRUM-86 original prompts have no revision label", () => {
  const turns = [turn("a")];
  assert.equal(revisionDepth(turns, turns[0]), 0);
  assert.equal(revisionLabel(turns, turns[0]), null);
});

test("SCRUM-86 revision chain depth comes from recorded lineage only", () => {
  const turns = [turn("a"), turn("b", "a"), turn("c", "b")];
  assert.equal(revisionDepth(turns, turns[1]), 1);
  assert.equal(revisionDepth(turns, turns[2]), 2);
  assert.match(revisionLabel(turns, turns[1]), /^Revision of an earlier prompt/);
  assert.match(revisionLabel(turns, turns[2]), /^Revision 2 of an earlier prompt/);
});

test("SCRUM-86 missing or cyclic parents cannot loop or invent history", () => {
  const orphan = turn("x", "missing");
  assert.equal(revisionDepth([orphan], orphan), 1);
  const a = turn("a", "b"); const b = turn("b", "a");
  assert.ok(revisionDepth([a, b], a) <= 2);
});

test("SCRUM-86 server verifies the revision parent and binds it to request identity", async () => {
  const chat = await read("src/lib/server/chat.ts");
  assert.match(chat, /findTurn\(sql, ownerId, threadId, revisionOf\)/);
  assert.match(chat, /The prompt being revised was not found/);
  assert.match(chat, /JSON\.stringify\(\[prompt, manual, revisionOf\]\)/);
  assert.match(chat, /trace\.revisionOf = job\.revisionOf/);
});

test("SCRUM-86 retry reuses the same request and revision, revise creates a linked new one", async () => {
  const hook = await read("src/hooks/useWorkspace.ts");
  assert.match(hook, /retry: \(\) => \{ if \(failed\) void execute\(failed\); \}/);
  assert.match(hook, /revisionOf: run\.revisionOf/);
  const view = await read("src/views/WorkspaceView.tsx");
  assert.match(view, /setRevising\(turn\.request_id\)/);
  assert.match(view, /sending saves a new revision and keeps the original/);
  const route = await read("app/api/threads/[id]/turns/route.ts");
  assert.match(route, /revisionOf === input\.requestId/);
});
