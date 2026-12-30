import assert from "node:assert/strict";
import test from "node:test";
import { isIntent, planPrompt, validatePlan } from "../src/lib/server/routing.ts";

const intentsOf = (prompt, manual = null) =>
  planPrompt(prompt, manual).steps.map((step) => step.task.intent);

test("classifier routes single-intent prompts", () => {
  assert.deepEqual(intentsOf("Write a Python function that returns the square of an integer"), ["code"]);
  assert.deepEqual(intentsOf("Summarize my uploaded document"), ["document"]);
  assert.deepEqual(intentsOf("Search for the latest price of gold"), ["search"]);
  assert.deepEqual(intentsOf("Generate an image of a mountain poster"), ["media"]);
});

test("document lookup wins over generic search wording", () => {
  assert.deepEqual(intentsOf("Find the deadline in my uploaded report"), ["document"]);
});

test("compound prompt decomposes with a then-dependency", () => {
  const { steps } = planPrompt("Write a Python script and then summarize the report", null);
  assert.equal(steps.length, 2);
  assert.deepEqual(steps.map((step) => step.task.intent), ["code", "document"]);
  assert.deepEqual(steps[1].task.dependsOn, ["task-1"]);
});

test("manual intent overrides classification", () => {
  const { steps, repaired } = planPrompt("anything at all", "search");
  assert.equal(repaired, false);
  assert.deepEqual(steps, [{ task: { id: "task-1", intent: "search", dependsOn: [] }, input: "anything at all" }]);
});

test("general chat prompt routes to the chat intent, never an empty plan", () => {
  assert.deepEqual(intentsOf("hello there friend"), ["chat"]);
  assert.deepEqual(
    intentsOf("tell me is the system is live and working and on backend which model you are using for this chat"),
    ["chat"],
  );
  assert.deepEqual(intentsOf("Generate an image of a mountain"), ["media"]);
  assert.deepEqual(intentsOf("Write a Python script and then explain it simply"), ["code", "chat"]);
});

test("isIntent accepts only known intents", () => {
  for (const intent of ["chat", "code", "document", "search", "media"]) assert.equal(isIntent(intent), true);
  for (const intent of ["", null, 42]) assert.equal(isIntent(intent), false);
});

const task = (id, intent = "code", dependsOn = []) => ({ id, intent, dependsOn });

test("validatePlan accepts a bounded dependency plan", () => {
  assert.equal(validatePlan([task("task-1"), task("task-2", "document", ["task-1"])]), true);
  assert.equal(validatePlan([]), true);
});

test("validatePlan rejects oversized, duplicate, and forward-referencing plans", () => {
  assert.equal(validatePlan(Array.from({ length: 9 }, (_, i) => task(`task-${i + 1}`))), false);
  assert.equal(validatePlan([task("task-1"), task("task-1")]), false);
  assert.equal(validatePlan([task("task-1", "code", ["task-2"]), task("task-2")]), false);
  assert.equal(validatePlan([task("task-1", "chat")]), true);
  assert.equal(validatePlan([task("task-1", "unknown")]), false);
  assert.equal(validatePlan([task("bad id")]), false);
});

test("validatePlan rejects excess dependencies and fan-out", () => {
  const roots = [task("task-1"), task("task-2"), task("task-3"), task("task-4")];
  assert.equal(validatePlan([...roots, task("task-5", "code", ["task-1", "task-2", "task-3", "task-4"])]), false);
  const fanOut = [task("task-1"),
    ...Array.from({ length: 5 }, (_, i) => task(`task-${i + 2}`, "code", ["task-1"]))];
  assert.equal(validatePlan(fanOut), false);
});
