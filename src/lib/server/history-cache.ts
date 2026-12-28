import { Redis } from "@upstash/redis";
import type { Turn } from "../types";
import {
  createCacheLatencyStats,
  recordCacheRead,
  summarizeCacheLatency,
  type CacheLatencyStats,
} from "./cache-latency.ts";
import { localMode } from "./settings.ts";

type CacheEntry = { revision: number; turns: Turn[]; expires: number };

declare global {
  var nexusHistoryCache: Map<string, CacheEntry> | undefined;
  var nexusHistoryCacheStats: CacheLatencyStats | undefined;
}
const memory = globalThis.nexusHistoryCache ??= new Map();
const stats = globalThis.nexusHistoryCacheStats ??= createCacheLatencyStats();
const url = process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.UPSTASH_REDIS_REST_TOKEN;
const redis = !localMode && url?.startsWith("https://") && token
  ? new Redis({ url, token, retry: false, signal: () => AbortSignal.timeout(900) })
  : null;

export function historyCacheStats() {
  return summarizeCacheLatency(stats, redis ? "redis" : "memory");
}

export async function readHistory(ownerId: string, threadId: string, revision: number) {
  const key = `nexus:history:${ownerId}:${threadId}`;
  const startedAt = performance.now();
  try {
    const entry = redis ? await redis.get<CacheEntry>(key) : memory.get(key);
    if (entry?.revision === revision && entry.expires > Date.now()) {
      recordCacheRead(stats, "hit", performance.now() - startedAt);
      return entry.turns;
    }
    recordCacheRead(stats, "miss", performance.now() - startedAt);
  } catch {
    recordCacheRead(stats, "error", performance.now() - startedAt);
    // History remains available from PostgreSQL if the cache is unavailable.
  }
  return null;
}

export async function writeHistory(ownerId: string, threadId: string, revision: number, turns: Turn[]) {
  const key = `nexus:history:${ownerId}:${threadId}`;
  const entry = { revision, turns, expires: Date.now() + 300_000 };
  try {
    if (redis) await redis.set(key, entry, { ex: 300 });
    else {
      if (memory.size >= 96) {
        const oldest = memory.keys().next().value;
        if (oldest) memory.delete(oldest);
      }
      memory.set(key, entry);
    }
  } catch {
    // The cache is an optimisation for durable history.
  }
}
