import assert from "node:assert/strict";
import test from "node:test";
import { runPlanSteps } from "../src/lib/server/dispatch.ts";

const step = (id, dependsOn = []) => ({ task: { id, dependsOn } });
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("IR-02 independent steps run in parallel and keep plan order", async () => {
  const started = [];
  const finished = [];
  const begin = performance.now();
  const outputs = await runPlanSteps([step("task-1"), step("task-2"), step("task-3")], async ({ task }) => {
    started.push(task.id);
    await delay(task.id === "task-1" ? 60 : 10);
    finished.push(task.id);
    return task.id;
  });
  const elapsed = performance.now() - begin;
  assert.deepEqual(started, ["task-1", "task-2", "task-3"]);
  assert.deepEqual(finished, ["task-2", "task-3", "task-1"], "later steps finish first, proving overlap");
  assert.deepEqual(outputs, ["task-1", "task-2", "task-3"], "outputs stay in plan order");
  assert.ok(elapsed < 110, `parallel dispatch took ${Math.round(elapsed)}ms, sequential would exceed 80ms of delays plus overhead`);
});

test("IR-02 dependent steps wait for prerequisites", async () => {
  const events = [];
  const outputs = await runPlanSteps(
    [step("task-1"), step("task-2", ["task-1"]), step("task-3")],
    async ({ task }, completed) => {
      events.push(`start:${task.id}`);
      if (task.id === "task-2") assert.equal(completed.get("task-1"), "done:task-1");
      await delay(task.id === "task-1" ? 40 : 5);
      events.push(`end:${task.id}`);
      return `done:${task.id}`;
    },
  );
  assert.ok(events.indexOf("start:task-2") > events.indexOf("end:task-1"));
  assert.ok(events.indexOf("start:task-3") < events.indexOf("end:task-1"), "independent step overlaps the prerequisite");
  assert.deepEqual(outputs, ["done:task-1", "done:task-2", "done:task-3"]);
});

test("IR-02 a failed step is isolated and blocks only its dependents", async () => {
  const run = async ({ task }, completed) => {
    try {
      if (task.dependsOn.some((id) => completed.get(id)?.status === "failed")) {
        return { id: task.id, status: "blocked" };
      }
      await delay(5);
      if (task.id === "task-1") throw new Error("provider exploded");
      return { id: task.id, status: "complete" };
    } catch {
      return { id: task.id, status: "failed" };
    }
  };
  const outputs = await runPlanSteps(
    [step("task-1"), step("task-2"), step("task-3", ["task-1"]), step("task-4", ["task-2"])],
    run,
  );
  assert.deepEqual(outputs.map((output) => output.status), ["failed", "complete", "blocked", "complete"]);
});

test("IR-02 unresolvable dependencies are rejected", async () => {
  await assert.rejects(
    runPlanSteps([step("task-1", ["task-2"]), step("task-2", ["task-1"])], async () => "x"),
    /cannot be resolved/,
  );
});
