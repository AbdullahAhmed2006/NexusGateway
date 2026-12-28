import assert from "node:assert/strict";
import test from "node:test";
import { runNfr03Benchmark } from "../scripts/benchmark-nfr03.mjs";

test("NFR-03 benchmark covers 100 sessions x 35 turns with disclosed failures", () => {
  const result = runNfr03Benchmark();
  assert.equal(result.sessions, 100);
  assert.equal(result.turnsPerSession, 35);
  assert.equal(result.totalTurns, 3500);
  assert.equal(result.extraction.expected, 500);
  assert.equal(result.recall.expected, 500);
  assert.ok(result.extraction.accuracy >= 0.95, JSON.stringify(result.failures));
  assert.ok(result.recall.accuracy >= 0.95, JSON.stringify(result.failures));
  assert.equal(result.secretLeaks, 0);
  assert.equal(result.staleCorrections, 0);
  assert.equal(result.failureCount, result.failures.length);
});
