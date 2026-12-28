import { percentile } from "./diagnostics.ts";

// NFR-01 routing/cache latency: measured cache outcomes only. Counts and
// durations, never keys, owner ids, or cached content. Samples are capped
// so a long-lived process does not grow without bound; summaries are
// per-instance evidence, not hosted or fleet-wide latency.
export type CacheOutcome = "hit" | "miss" | "error";

export type CacheLatencyStats = {
  hits: number;
  misses: number;
  errors: number;
  readLatencyMs: number[];
};

export const MAX_CACHE_LATENCY_SAMPLES = 512;

export function createCacheLatencyStats(): CacheLatencyStats {
  return { hits: 0, misses: 0, errors: 0, readLatencyMs: [] };
}

export function recordCacheRead(
  stats: CacheLatencyStats,
  outcome: CacheOutcome,
  latencyMs: number,
) {
  if (outcome === "hit") stats.hits += 1;
  else if (outcome === "miss") stats.misses += 1;
  else stats.errors += 1;
  stats.readLatencyMs.push(Math.max(0, latencyMs));
  if (stats.readLatencyMs.length > MAX_CACHE_LATENCY_SAMPLES) {
    stats.readLatencyMs.splice(
      0,
      stats.readLatencyMs.length - MAX_CACHE_LATENCY_SAMPLES,
    );
  }
}

export function summarizeCacheLatency(stats: CacheLatencyStats, backend: string) {
  const samples = stats.readLatencyMs;
  const reads = stats.hits + stats.misses + stats.errors;
  return {
    backend,
    reads,
    hits: stats.hits,
    misses: stats.misses,
    errors: stats.errors,
    // Unknown is not zero: with no measured reads there is no hit ratio
    // and no latency to report.
    hitRatio: reads ? stats.hits / reads : null,
    readLatencyMs: {
      samples: samples.length,
      p50: samples.length ? percentile(samples, 0.5) : null,
      p95: samples.length ? percentile(samples, 0.95) : null,
      max: samples.length ? Math.max(...samples) : null,
    },
  };
}
