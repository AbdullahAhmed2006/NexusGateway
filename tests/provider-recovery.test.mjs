import assert from "node:assert/strict";
import test from "node:test";
import { ProviderFailure, runProviderRecovery } from "../src/lib/server/provider-recovery.ts";

const provider = (id, environment = "on-premises") => ({
  entry: { id, environment },
  base: new URL("https://example.invalid/"),
  digest: "test",
});
const output = { summary: "ok", language: "python", code: "def square(x):\n    return x * x" };
const noFallback = async () => false;
const noSelect = async () => null;

test("SCRUM-57 format failure gets one repair retry", async () => {
  const calls = [];
  const result = await runProviderRecovery({
    initial: provider("local"), deadline: Date.now() + 1000,
    attempt: async (adapter, repair) => {
      calls.push([adapter.entry.id, repair]);
      if (!repair) throw new ProviderFailure("format");
      return output;
    },
    canFallback: noFallback, selectFallback: noSelect,
  });
  assert.equal(result.ok, true);
  assert.equal(result.repair, true);
  assert.deepEqual(calls, [["local", false], ["local", true]]);
});

test("SCRUM-57 unavailable local provider falls back externally with consent", async () => {
  const calls = [];
  const result = await runProviderRecovery({
    initial: provider("local"), deadline: Date.now() + 1000,
    attempt: async (adapter) => {
      calls.push(adapter.entry.id);
      if (adapter.entry.id === "local") throw new ProviderFailure("unavailable");
      return output;
    },
    canFallback: async () => true,
    selectFallback: async (adapter) => {
      assert.equal(adapter.entry.id, "local");
      return provider("external", "external");
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.adapter.entry.environment, "external");
  assert.deepEqual(calls, ["local", "external"]);
});

test("SCRUM-57 unavailable local provider does not fall back without consent", async () => {
  let selected = false;
  const result = await runProviderRecovery({
    initial: provider("local"), deadline: Date.now() + 1000,
    attempt: async () => { throw new ProviderFailure("unavailable"); },
    canFallback: noFallback,
    selectFallback: async () => { selected = true; return provider("external", "external"); },
  });
  assert.deepEqual({ ok: result.ok, failure: result.failure, selected }, { ok: false, failure: "unavailable", selected: false });
});

test("SCRUM-57 consent and timeout failures do not retry or fall back", async () => {
  for (const category of ["consent", "timed-out"]) {
    let calls = 0;
    const result = await runProviderRecovery({
      initial: provider("external", "external"), deadline: Date.now() + 1000,
      attempt: async () => { calls++; throw new ProviderFailure(category); },
      canFallback: async () => true,
      selectFallback: async () => provider("other", "external"),
    });
    assert.equal(result.ok, false);
    assert.equal(result.failure, category);
    assert.equal(calls, 1);
  }
});

test("SCRUM-57 external unavailable and repeated format failures stop after bounded attempts", async () => {
  let externalCalls = 0;
  const external = await runProviderRecovery({
    initial: provider("external", "external"), deadline: Date.now() + 1000,
    attempt: async () => { externalCalls++; throw new ProviderFailure("unavailable"); },
    canFallback: async () => true,
    selectFallback: async () => provider("other", "external"),
  });
  assert.equal(external.failure, "unavailable");
  assert.equal(externalCalls, 1);

  let formatCalls = 0;
  const format = await runProviderRecovery({
    initial: provider("local"), deadline: Date.now() + 1000,
    attempt: async () => { formatCalls++; throw new ProviderFailure("format"); },
    canFallback: async () => true,
    selectFallback: async () => provider("external", "external"),
  });
  assert.equal(format.failure, "format");
  assert.equal(formatCalls, 2);
});
