import type { Sql } from "./db";

/**
 * SM-04 token-budget monitoring (SCRUM-82), Slice 1: capture + persist.
 *
 * Measured counts come from the provider (Ollama's final stream frame:
 * `prompt_eval_count` / `eval_count`). They are never estimated here:
 * when the provider does not report counts, usage stays `null`
 * (unknown), which is not the same as zero. Estimates live behind the
 * SM-03 `TokenBudgetMonitor` seam in memory.ts and are not touched by
 * this slice; calibration against these measured events is Slice 4.
 *
 * The hosted migration is applied by an admin (Abdullah). Until then
 * `hasUsageTable` keeps capture a graceful no-op, following the
 * `hasMemoryTables` pattern, so deploying this code first is safe.
 */

export type MeasuredTokenUsage = {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  source: "ollama";
  measured: true;
};

export type DispatchUsageEvent = {
  attemptIndex: number;
  providerProfileId: string;
  provider: string;
  model: string;
  environment: string;
  repair: boolean;
  outcome: "complete" | "failed";
  usage: MeasuredTokenUsage | null;
  inputChars: number;
};

/** Daily token budget (SM-04). Default 200k tokens/day, env-configurable. */
export const defaultDailyTokenBudget = 200_000;

/** Warn at 80% of the daily budget; block new model calls at 100% (later slice). */
export const usageWarningThreshold = 0.8;

export function dailyTokenBudget(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.NEXUS_DAILY_TOKEN_BUDGET;
  if (raw === undefined) return defaultDailyTokenBudget;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : defaultDailyTokenBudget;
}

/**
 * Parse measured counts from an Ollama final frame. Both counts must be
 * non-negative integers; anything else (missing, float, string,
 * negative) returns null. Counts are never guessed.
 */
export function parseOllamaUsage(frame: unknown): MeasuredTokenUsage | null {
  if (!frame || typeof frame !== "object") return null;
  const { prompt_eval_count: input, eval_count: output } = frame as {
    prompt_eval_count?: unknown;
    eval_count?: unknown;
  };
  if (!Number.isInteger(input) || !Number.isInteger(output)) return null;
  const inputTokens = input as number;
  const outputTokens = output as number;
  if (inputTokens < 0 || outputTokens < 0) return null;
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    source: "ollama",
    measured: true,
  };
}

export async function hasUsageTable(sql: Sql): Promise<boolean> {
  const rows = await sql.query<{ present: boolean }>(`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'nexus' AND table_name = 'model_usage_events'
    ) AS present
  `);
  return rows[0]?.present === true;
}

/**
 * Persist one row per dispatch attempt, owner-scoped. Idempotent on
 * (owner_id, request_id, attempt_index): replaying a request never
 * double-counts usage. Returns the number of rows actually inserted.
 * No-ops (0) when the hosted migration has not been applied yet.
 * Prompt/answer text is never stored here, only counts and metadata.
 */
export async function recordUsageEvents(
  sql: Sql,
  ownerId: string,
  threadId: string,
  requestId: string,
  events: readonly DispatchUsageEvent[],
): Promise<number> {
  if (!events.length || !(await hasUsageTable(sql))) return 0;
  let inserted = 0;
  for (const event of events) {
    const rows = await sql.query<{ id: number }>(`
      INSERT INTO nexus.model_usage_events (
        owner_id, thread_id, request_id, attempt_index,
        provider_profile, provider, model, environment,
        repair, outcome, input_tokens, output_tokens, input_chars, source
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
      ON CONFLICT (owner_id, request_id, attempt_index) DO NOTHING
      RETURNING id
    `, [
      ownerId, threadId, requestId, event.attemptIndex,
      event.providerProfileId, event.provider, event.model, event.environment,
      event.repair, event.outcome,
      event.usage?.inputTokens ?? null,
      event.usage?.outputTokens ?? null,
      event.inputChars,
      event.usage?.source ?? null,
    ]);
    inserted += rows.length;
  }
  return inserted;
}
