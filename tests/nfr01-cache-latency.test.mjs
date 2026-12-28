import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  createCacheLatencyStats,
  MAX_CACHE_LATENCY_SAMPLES,
  recordCacheRead,
  summarizeCacheLatency,
} from "../src/lib/server/cache-latency.ts";

test("NFR-01 cache summary reports measured hits, misses and latency", () => {
  const stats = createCacheLatencyStats();
  recordCacheRead(stats, "hit", 1);
  recordCacheRead(stats, "hit", 3);
  recordCacheRead(stats, "miss", 10);
  recordCacheRead(stats, "error", 900);
  const summary = summarizeCacheLatency(stats, "memory");
  assert.equal(summary.reads, 4);
  assert.equal(summary.hits, 2);
  assert.equal(summary.misses, 1);
  assert.equal(summary.errors, 1);
  assert.equal(summary.hitRatio, 0.5);
  assert.equal(summary.readLatencyMs.samples, 4);
  assert.equal(summary.readLatencyMs.max, 900);
  assert.ok(summary.readLatencyMs.p95 >= summary.readLatencyMs.p50);
});

test("NFR-01 unknown is not zero when nothing was measured", () => {
  const summary = summarizeCacheLatency(createCacheLatencyStats(), "memory");
  assert.equal(summary.reads, 0);
  assert.equal(summary.hitRatio, null);
  assert.equal(summary.readLatencyMs.p50, null);
  assert.equal(summary.readLatencyMs.p95, null);
  assert.equal(summary.readLatencyMs.max, null);
});

test("NFR-01 latency samples are capped and negative durations clamped", () => {
  const stats = createCacheLatencyStats();
  for (let i = 0; i < MAX_CACHE_LATENCY_SAMPLES + 50; i++) {
    recordCacheRead(stats, "hit", i === 0 ? -5 : 1);
  }
  assert.equal(stats.readLatencyMs.length, MAX_CACHE_LATENCY_SAMPLES);
  assert.ok(stats.readLatencyMs.every((value) => value >= 0));
});

test("NFR-01 history cache records every read outcome without content", async () => {
  const source = await readFile(
    new URL("../src/lib/server/history-cache.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /recordCacheRead\(stats, "hit"/);
  assert.match(source, /recordCacheRead\(stats, "miss"/);
  assert.match(source, /recordCacheRead\(stats, "error"/);
  assert.match(source, /export function historyCacheStats/);
  const summary = summarizeCacheLatency(createCacheLatencyStats(), "redis");
  assert.ok(!JSON.stringify(summary).match(/owner|thread|prompt|turns/i));
});

test("NFR-01 benchmark and docs make no hosted latency claim", async () => {
  const benchmark = await readFile(
    new URL("../scripts/benchmark-nfr.mjs", import.meta.url),
    "utf8",
  );
  const docs = await readFile(
    new URL("../docs/nfr-verification.md", import.meta.url),
    "utf8",
  );
  assert.match(benchmark, /nfr01CacheLatency/);
  assert.match(benchmark, /readHistory/);
  assert.match(docs, /NFR-01 routing\/cache latency/);
  assert.match(docs, /not hosted Redis latency/);
});
