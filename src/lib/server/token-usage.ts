import type { Sql } from "./db";
import { defaultTokenBudget, defaultTokenMonitor } from "./memory.ts";
import type { TokenBudgetMonitor } from "./memory.ts";

/**
 * SM-04 token-budget monitoring (SCRUM-82), Slice 1: capture + persist.
 *
 * Measured counts come from the provider (Ollama's final stream frame:
 * `prompt_eval_count` / `eval_count`). They are never estimated here:
 * when the provider does not report counts, usage stays `null`
 * (unknown), which is not the same as zero. Estimates live behind the
 * SM-03 `TokenBudgetMonitor` seam in memory.ts; Slice 4 (below)
 * calibrates that estimate against these measured events without
 * changing the interface or memory.ts.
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

/** Warn at 80% of the daily budget; block new model calls at 100% (Slice 5). */
export const usageWarningThreshold = 0.8;
export const usageBlockThreshold = 1.0;

/** Detailed usage events are kept 90 days; daily aggregates indefinite. */
export const usageRetentionDays = 90;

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

export type TokenUsageByModel = {
  providerProfile: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  measuredDispatches: number;
  unknownDispatches: number;
};

export type TokenUsageSummary = {
  available: boolean;
  windowHours: 24;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  measuredDispatches: number | null;
  unknownDispatches: number | null;
  budgetTokens: number;
  ratio: number | null;
  warning: boolean;
  byModel: TokenUsageByModel[];
};

/**
 * SM-04 Slice 2: last-24h measured usage for one owner.
 * Totals sum only dispatches where the provider reported counts;
 * dispatches without counts are reported separately as unknown
 * (unknown is not zero). When the hosted migration has not been
 * applied yet, available is false and numeric totals are null,
 * never fake zeros. Budget defaults to 200k tokens/day
 * (env-configurable); warning at 80%. This summary only reports;
 * Slice 5 enforcement lives in checkTokenBudgetBlock below.
 */
export async function readTokenUsage(
  sql: Sql,
  ownerId: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<TokenUsageSummary> {
  const budgetTokens = dailyTokenBudget(env);
  if (!(await hasUsageTable(sql))) {
    return {
      available: false,
      windowHours: 24,
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      measuredDispatches: null,
      unknownDispatches: null,
      budgetTokens,
      ratio: null,
      warning: false,
      byModel: [],
    };
  }
  const rows = await sql.query<{
    provider_profile: string;
    model: string;
    input_tokens: number;
    output_tokens: number;
    measured_dispatches: number;
    unknown_dispatches: number;
  }>(`
    SELECT provider_profile, model,
      coalesce(sum(input_tokens), 0)::int AS input_tokens,
      coalesce(sum(output_tokens), 0)::int AS output_tokens,
      count(*) FILTER (WHERE input_tokens IS NOT NULL)::int AS measured_dispatches,
      count(*) FILTER (WHERE input_tokens IS NULL)::int AS unknown_dispatches
    FROM nexus.model_usage_events
    WHERE owner_id = $1 AND created_at > now() - interval '1 day'
    GROUP BY provider_profile, model
    ORDER BY provider_profile, model
  `, [ownerId]);
  const byModel: TokenUsageByModel[] = rows.map((row) => ({
    providerProfile: row.provider_profile,
    model: row.model,
    inputTokens: Number(row.input_tokens),
    outputTokens: Number(row.output_tokens),
    totalTokens: Number(row.input_tokens) + Number(row.output_tokens),
    measuredDispatches: Number(row.measured_dispatches),
    unknownDispatches: Number(row.unknown_dispatches),
  }));
  const inputTokens = byModel.reduce((sum, entry) => sum + entry.inputTokens, 0);
  const outputTokens = byModel.reduce((sum, entry) => sum + entry.outputTokens, 0);
  const totalTokens = inputTokens + outputTokens;
  const ratio = budgetTokens > 0 ? totalTokens / budgetTokens : null;
  return {
    available: true,
    windowHours: 24,
    inputTokens,
    outputTokens,
    totalTokens,
    measuredDispatches: byModel.reduce((sum, entry) => sum + entry.measuredDispatches, 0),
    unknownDispatches: byModel.reduce((sum, entry) => sum + entry.unknownDispatches, 0),
    budgetTokens,
    ratio,
    warning: ratio !== null && ratio >= usageWarningThreshold,
    byModel,
  };
}

/**
 * SM-04 Slice 4: calibrated TokenBudgetMonitor.
 *
 * The SM-03 monitor interface is sync and text-only, so its estimate
 * can never be a measured count: the provider reports tokens after
 * dispatch, and prompt_eval_count also covers system/schema text.
 * Instead the chars/4 heuristic is calibrated with the owner's recent
 * measured ratio (input_tokens / input_chars). The result is still
 * an estimate, labelled as such everywhere; memory.ts and the
 * TokenBudgetMonitor interface are unchanged.
 *
 * Guardrails: at least 5 measured dispatches and 1,000 measured
 * input chars, and the ratio must sit in a sane range, otherwise the
 * default chars/4 monitor is used. A bad calibration must never
 * distort the 80% distillation trigger.
 */
export const calibrationMinDispatches = 5;
export const calibrationMinInputChars = 1_000;
export const calibrationMinTokensPerChar = 0.05;
export const calibrationMaxTokensPerChar = 1.0;

export type CalibrationStats = {
  measuredDispatches: number;
  inputTokens: number;
  inputChars: number;
};

/** Measured tokens-per-char ratio, or null when data is too thin or implausible. */
export function calibrationTokensPerChar(stats: CalibrationStats): number | null {
  if (stats.measuredDispatches < calibrationMinDispatches) return null;
  if (stats.inputChars < calibrationMinInputChars) return null;
  if (!Number.isFinite(stats.inputTokens) || stats.inputTokens <= 0) return null;
  const ratio = stats.inputTokens / stats.inputChars;
  if (ratio < calibrationMinTokensPerChar || ratio > calibrationMaxTokensPerChar) return null;
  return ratio;
}

export function createCalibratedTokenMonitor(input: {
  budget?: number;
  tokensPerChar: number | null;
}): TokenBudgetMonitor {
  const budget = input.budget ?? defaultTokenBudget;
  const ratio = input.tokensPerChar;
  if (
    ratio === null || !Number.isFinite(ratio)
    || ratio < calibrationMinTokensPerChar || ratio > calibrationMaxTokensPerChar
  ) {
    return budget === defaultTokenBudget
      ? defaultTokenMonitor
      : { budget, estimate: (text) => Math.ceil(text.length / 4) };
  }
  return { budget, estimate: (text) => Math.ceil(text.length * ratio) };
}

/**
 * Build the monitor for one owner from their measured usage over the
 * last 30 days (complete Ollama dispatches only). Falls back to the
 * default chars/4 monitor when the hosted migration has not been
 * applied yet or measured data is too thin — never a fake ratio.
 */
export async function readCalibratedTokenMonitor(
  sql: Sql,
  ownerId: string,
): Promise<TokenBudgetMonitor> {
  if (!(await hasUsageTable(sql))) return defaultTokenMonitor;
  const rows = await sql.query<{
    measured_dispatches: number;
    input_tokens: number;
    input_chars: number;
  }>(`
    SELECT count(*)::int AS measured_dispatches,
      coalesce(sum(input_tokens), 0)::int AS input_tokens,
      coalesce(sum(input_chars), 0)::int AS input_chars
    FROM nexus.model_usage_events
    WHERE owner_id = $1 AND source = 'ollama' AND outcome = 'complete'
      AND input_tokens IS NOT NULL AND input_chars > 0
      AND created_at > now() - interval '30 days'
  `, [ownerId]);
  const row = rows[0];
  const tokensPerChar = calibrationTokensPerChar({
    measuredDispatches: Number(row?.measured_dispatches ?? 0),
    inputTokens: Number(row?.input_tokens ?? 0),
    inputChars: Number(row?.input_chars ?? 0),
  });
  return createCalibratedTokenMonitor({ tokensPerChar });
}

/**
 * SM-04 Slice 5: 100% daily-budget block + 90-day retention purge.
 *
 * Enforcement is soft and honest: it blocks only new model dispatch,
 * and only on measured usage. When the hosted migration has not been
 * applied yet (available: false) or the usage read fails, nothing is
 * blocked — unknown usage must never lock an owner out. Documents,
 * memory and non-model tasks stay accessible; the caller only checks
 * this when a turn actually needs a model call.
 */
export type TokenBudgetBlock = {
  blocked: boolean;
  available: boolean;
  ratio: number | null;
  totalTokens: number | null;
  budgetTokens: number;
  message: string | null;
};

export function evaluateTokenBudgetBlock(summary: TokenUsageSummary): TokenBudgetBlock {
  const blocked = summary.available
    && summary.ratio !== null
    && summary.ratio >= usageBlockThreshold;
  return {
    blocked,
    available: summary.available,
    ratio: summary.ratio,
    totalTokens: summary.totalTokens,
    budgetTokens: summary.budgetTokens,
    message: blocked
      ? `Your daily token budget has been reached (${summary.totalTokens} of ${summary.budgetTokens} tokens used in the last 24 hours). New model calls are paused until usage drops below the budget; your documents and memory remain available.`
      : null,
  };
}

export async function checkTokenBudgetBlock(
  sql: Sql,
  ownerId: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<TokenBudgetBlock> {
  try {
    return evaluateTokenBudgetBlock(await readTokenUsage(sql, ownerId, env));
  } catch {
    // Graceful: a usage-read failure never blocks model calls.
    return {
      blocked: false,
      available: false,
      ratio: null,
      totalTokens: null,
      budgetTokens: dailyTokenBudget(env),
      message: null,
    };
  }
}

/**
 * Retention purge (scheduled-safe helper): delete this owner's
 * detailed usage events older than the retention window (default
 * 90 days) and return how many rows were deleted. Owner-scoped both
 * by the explicit owner_id filter and by the access_own RLS policy,
 * so one owner's purge can never touch another owner's events.
 * Daily aggregates, when added, live separately and are kept
 * indefinite — this helper only removes detailed events. No-ops (0)
 * before the hosted migration; the DELETE grant itself ships in
 * migration 202612290008, which an admin applies hosted.
 */
export async function purgeExpiredUsageEvents(
  sql: Sql,
  ownerId: string,
  retentionDays: number = usageRetentionDays,
): Promise<number> {
  const days = Number.isInteger(retentionDays) && retentionDays > 0
    ? retentionDays
    : usageRetentionDays;
  if (!(await hasUsageTable(sql))) return 0;
  const rows = await sql.query<{ id: number }>(`
    DELETE FROM nexus.model_usage_events
    WHERE owner_id = $1
      AND created_at < now() - ($2 || ' days')::interval
    RETURNING id
  `, [ownerId, String(days)]);
  return rows.length;
}

/** Scheduler entry (SM-04): purge expired detailed usage for all owners.
 * Called only by the CRON_SECRET-protected cron route. */
export async function purgeAllExpiredUsageEvents(
  sql: Sql,
  retentionDays: number = usageRetentionDays,
): Promise<number> {
  const days = Number.isInteger(retentionDays) && retentionDays > 0 ? retentionDays : usageRetentionDays;
  if (!(await hasUsageTable(sql))) return 0;
  const rows = await sql.query<{ id: number }>(`
    DELETE FROM nexus.model_usage_events
    WHERE created_at < now() - ($1 || ' days')::interval
    RETURNING id
  `, [String(days)]);
  return rows.length;
}
