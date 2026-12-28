import assert from "node:assert/strict";
import test from "node:test";
import { percentile, summarizeTrace } from "../src/lib/server/diagnostics.ts";
import { planPrompt, validatePlan } from "../src/lib/server/routing.ts";

test("NFR-02 routing plan is bounded and fast locally", () => {
  const samples = [];
  for (let i = 0; i < 200; i++) {
    const start = performance.now();
    const plan = planPrompt("Search sources and then write Python code", null);
    assert.equal(validatePlan(plan.steps.map((s) => s.task)), true);
    samples.push(performance.now() - start);
  }
  assert.ok(percentile(samples, .95) < 50);
});

test("NFR-05 trace summary is observable without content or secrets", () => {
  const summary = summarizeTrace({ version: "2.1.0", manual: null, steps: [
    { id: "task-1", intent: "code", dependsOn: [], profile: "local", provider: "ollama", model: "gemma4:e4b", status: "complete", durationMs: 9, detail: "password hunter2" },
  ]});
  assert.equal(summary.stepCount, 1);
  assert.equal(summary.counts.complete, 1);
  assert.ok(!JSON.stringify(summary).includes("hunter2"));
});
