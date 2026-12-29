import type { Intent, RouteTrace, TaskResult, TraceStep, Turn } from "../types";
import { currentConsents, lockOwner } from "./consent";
import { digest } from "./credentials";
import { forOwner } from "./db";
import { runPlanSteps } from "./dispatch";
import { hasDocumentChunks, searchDocumentChunks } from "./document-index";
import { excerptWithLocation, hasDocumentLifecycle } from "./documents";
import type { Sql } from "./db";
import { HttpError } from "./http";
import { recordTurnMemory } from "./memory";
import { modelCallsPerDay, permitsRemote, readRoutingPreference } from "./provider-policy";
import {
  codeInputFits,
  generateCode,
  generateCodeViaPool,
  hasConfiguredModel,
  poolConfigured,
  PoolHttpError,
  PoolQuotaError,
  PoolQueueTimeoutError,
  providerPoolEntry,
  ProviderFailure,
  selectCodeProvider,
} from "./providers";
import { runProviderRecovery } from "./provider-recovery";
import { checkTokenBudgetBlock, readCalibratedTokenMonitor, recordUsageEvents } from "./token-usage";
import type { DispatchUsageEvent, MeasuredTokenUsage } from "./token-usage";
import type { CodeProvider } from "./providers";
import { emptyTrace, planPrompt, registryVersion, renderLocalExample, validatePlan } from "./routing";
import { localMode } from "./settings";

type PlannedStep = ReturnType<typeof planPrompt>["steps"][number];
type Reservation = {
  ownerId: string;
  threadId: string;
  requestId: string;
  prompt: string;
  manual: Intent | null;
  plan: PlannedStep[];
  repairedPlan: boolean;
  allowRemote: boolean;
  modelCalls: number;
  revisionOf: string | null;
};

const clarify = "Which task should Nexus run? Ask for source code, name a term to find in a document, or choose an intent in the composer.";
const fence = "\x60\x60\x60";

function notice(step: PlannedStep, summary: string): TaskResult {
  return { taskId: step.task.id, intent: step.task.intent, summary, kind: "notice" };
}

async function documentResult(ownerId: string, step: PlannedStep) {
  return forOwner(ownerId, async (sql) => {
    await lockOwner(sql, ownerId);
    const consent = await currentConsents(sql, ownerId);
    if (!consent.vectorization?.accepted) {
      const result = notice(step, "Document matching is off. Enable document indexing in Privacy to use an uploaded document.");
      return { result, allowed: false };
    }
    const query = step.input.match(/"([^"]+)"/)?.[1]
      || step.input.replace(/\b(?:the|a|an|for|about|my|in|find|look|up|document|docs|search|from|uploaded|what|is|was|show|me)\b/gi, " ").trim();
    if (!query) return { result: notice(step, 'Add a term, for example Find "project deadline" in my document.'), allowed: true };
    const lifecycle = await hasDocumentLifecycle(sql);
    // VR-02: hybrid BM25 + local hashed-vector ranking over owner-scoped
    // chunks when the chunk index exists; grounded excerpts carry chunk
    // IDs for VR-03/VR-07. Hosted schemas without the chunk migration
    // fall through to the tsvector match below.
    if (await hasDocumentChunks(sql)) {
      const sources = await searchDocumentChunks(sql, ownerId, query, lifecycle, 5);
      if (sources.length) {
        const [top] = sources;
        const result: TaskResult = {
          ...notice(step, `Matched ${top.name}.`), kind: "evidence",
          source: { id: top.id, name: top.name, excerpt: top.excerpt, location: top.location, chunkId: top.chunkId, score: top.score },
          sources,
        };
        return { result, allowed: true };
      }
    }
    const [matched] = await sql.query<{ id: string; name: string; content: string }>(`
      SELECT id, name, content
      FROM nexus.documents
      WHERE owner_id = $1 ${lifecycle ? "AND state = 'active'" : ''}
        AND search_index @@ plainto_tsquery('simple', $2)
      ORDER BY ts_rank(search_index, plainto_tsquery('simple', $2)) DESC, created_at DESC LIMIT 1
    `, [ownerId, query]);
    const source = matched
      ? { id: matched.id, name: matched.name, ...excerptWithLocation(matched.content, query) }
      : undefined;
    const result: TaskResult = source
      ? { ...notice(step, `Matched ${source.name}.`), kind: "evidence", source }
      : notice(step, "No indexed document matched that term.");
    return { result, allowed: true };
  });
}

function summarizeResult(result: TaskResult) {
  if (result.kind === "code") return `${result.summary}\n\n${fence}${result.language}\n${result.code}\n${fence}`;
  if (result.kind === "evidence") return `${result.summary}\n\n${result.source.excerpt}`;
  return result.summary;
}

async function findTurn(sql: Sql, ownerId: string, threadId: string, requestId: string) {
  const [turn] = await sql.query<Turn>(`
    SELECT request_id, prompt, answer, trace, results, created_at FROM nexus.turns
    WHERE owner_id = $1 AND thread_id = $2 AND request_id = $3
  `, [ownerId, threadId, requestId]);
  return turn;
}

export async function reserveTurn(ownerId: string, threadId: string, requestId: string, prompt: string, manual: Intent | null, revisionOf: string | null = null) {
  const { steps: plan, repaired: repairedPlan } = planPrompt(prompt, manual);
  if (!validatePlan(plan.map(({ task }) => task))) throw new HttpError(422, "Use up to eight ordered tasks with supported dependencies.");
  // SCRUM-86: the revision parent is part of the request identity, so a
  // safe retry replays only the exact same revision, never a different one.
  const requestDigest = await digest("turn request", JSON.stringify([prompt, manual, revisionOf]));
  return forOwner(ownerId, async (sql): Promise<{ turn: Turn } | { reservation: Reservation }> => {
    await lockOwner(sql, ownerId);
    const thread = await sql.query("SELECT id FROM nexus.threads WHERE owner_id = $1 AND id = $2 AND NOT archived FOR UPDATE", [ownerId, threadId]);
    if (!thread.length) throw new HttpError(404, "This conversation was not found.");
    const existing = await findTurn(sql, ownerId, threadId, requestId);
    if (existing) {
      if (existing.prompt !== prompt || existing.trace.manual !== manual || (existing.trace.revisionOf ?? null) !== revisionOf) {
        throw new HttpError(409, "This request ID already belongs to a different prompt.");
      }
      return { turn: existing };
    }

    const [job] = await sql.query<{ request_digest: string; state: string; error: string | null; fresh: boolean }>(`
      SELECT request_digest, state, error, created_at > now() - interval '90 seconds' AS fresh
      FROM nexus.turn_jobs WHERE owner_id = $1 AND thread_id = $2 AND request_id = $3
    `, [ownerId, threadId, requestId]);
    if (job) {
      // Jobs reserved before SCRUM-86 used a digest without revisionOf;
      // accept that form only for non-revision retries.
      const legacyDigest = revisionOf ? null : await digest("turn request", JSON.stringify([prompt, manual]));
      if (job.request_digest !== requestDigest && job.request_digest !== legacyDigest) throw new HttpError(409, "This request ID already belongs to a different prompt.");
      if (job.state === "running" && job.fresh) throw new HttpError(409, "This response is still processing. Retry shortly to recover it.");
      throw new HttpError(409, job.error ?? "This response could not be recovered. Edit the prompt to start a new request.");
    }

    if (revisionOf) {
      // A revision must point at a real saved turn in this conversation;
      // lineage is recorded, never invented.
      const parent = await findTurn(sql, ownerId, threadId, revisionOf);
      if (!parent) throw new HttpError(422, "The prompt being revised was not found in this conversation.");
    }
    const preference = await readRoutingPreference(sql, ownerId);
    const codeTasks = plan.filter(({ task, input }) => task.intent === "code" && codeInputFits(input)).length;
    // Reserve per code task: initial attempt + one repair/fallback.
    // With pool keys and external consent, one extra dispatch covers a
    // 429/5xx retry on the next key (see produceCode dispatch budget).
    const callsPerCodeTask = preference.allow_remote && poolConfigured() ? 3 : 2;
    const modelCalls = hasConfiguredModel(preference.allow_remote) ? codeTasks * callsPerCodeTask : 0;
    if (modelCalls) {
      const [limit] = await sql.query<{ total: number }>(`
        SELECT coalesce(sum(model_calls), 0)::int AS total FROM nexus.turn_jobs
        WHERE owner_id = $1 AND created_at > now() - interval '1 day'
      `, [ownerId]);
      if (limit.total + modelCalls > modelCallsPerDay) throw new HttpError(429, "Your model request allowance has been reached. Try again later.");
      // SM-04 Slice 5: at 100% of the measured daily token budget,
      // pause new model calls with a clear message. Only turns that
      // need a model dispatch reach this check, so documents, memory
      // and non-model tasks stay accessible. Unavailable usage
      // (migration not applied yet) never blocks.
      const budgetBlock = await checkTokenBudgetBlock(sql, ownerId);
      if (budgetBlock.blocked) throw new HttpError(429, budgetBlock.message ?? "Your daily token budget has been reached. Try again later.");
    }
    await sql.query(`
      INSERT INTO nexus.turn_jobs (owner_id, thread_id, request_id, request_digest, state, model_calls)
      VALUES ($1, $2, $3, $4, 'running', $5)
    `, [ownerId, threadId, requestId, requestDigest, modelCalls]);
    return { reservation: { ownerId, threadId, requestId, prompt, manual, plan, repairedPlan, allowRemote: preference.allow_remote, modelCalls, revisionOf } };
  });
}

async function dispatchCode(ownerId: string, adapter: CodeProvider, input: string, repair: boolean, deadline: number, onDispatch: () => void, onUsage?: (usage: MeasuredTokenUsage) => void) {
  const start = () => generateCode(adapter, input, repair, deadline, onDispatch, onUsage);
  if (adapter.entry.environment !== "external") return start();

  const dispatch = await forOwner(ownerId, async (sql) => {
    // Start the request under the same owner lock used to change consent.
    await lockOwner(sql, ownerId);
    if (!(await readRoutingPreference(sql, ownerId)).allow_remote) return null;
    const response = start();
    void response.catch(() => undefined);
    return { response };
  });
  if (!dispatch) throw new ProviderFailure("consent");
  return dispatch.response;
}

async function produceCode(job: Reservation, step: PlannedStep, deadline: number, onDispatch: () => void, usageEvents: DispatchUsageEvent[]) {
  const { ownerId } = job;
  const { task, input } = step;
  const allowRemote = job.modelCalls > 0 && job.allowRemote && await permitsRemote(ownerId);
  // Dispatch budget per code step matches the reservation in reserveTurn:
  // 2 without the pool, 3 with pool keys and external consent.
  const dispatchBudget = allowRemote && poolConfigured() ? 3 : 2;
  let dispatched = 0;
  const countedDispatch = () => { dispatched += 1; onDispatch(); };

  // IR-03: the pool is an external fallback/primary only under the same
  // explicit external-provider consent as external Ollama, re-checked
  // before every attempt. On-premises Ollama keeps priority, so existing
  // behaviour is unchanged whenever it answers.
  const tryPool = async (repair: boolean, repairRetried = false): Promise<{
    entry: ReturnType<typeof providerPoolEntry>;
    result: TaskResult;
    status: "complete" | "blocked" | "failed";
    detail: string;
  } | null> => {
    if (!allowRemote || !poolConfigured() || dispatched >= dispatchBudget) return null;
    try {
      const pooled = await generateCodeViaPool({
        userId: ownerId,
        input,
        repair,
        deadline,
        maxAttempts: dispatchBudget - dispatched,
        onDispatch: countedDispatch,
        beforeDispatch: async () => {
          if (!await permitsRemote(ownerId)) throw new ProviderFailure("consent");
        },
      });
      const result: TaskResult = { taskId: task.id, intent: task.intent, kind: "code", ...pooled.output };
      const detail = `Validated source returned by ${pooled.entry.provider} via the provider pool (key ${pooled.maskedKeyId})`;
      return { entry: pooled.entry, result, status: "complete" as const, detail };
    } catch (error) {
      const entry = providerPoolEntry();
      if (error instanceof PoolQuotaError) {
        return {
          entry,
          result: notice(step, error.reason),
          status: "blocked" as const,
          detail: "Per-user provider quota reached",
        };
      }
      if (error instanceof PoolQueueTimeoutError) {
        const detail = "All configured model providers are busy";
        return {
          entry,
          result: notice(step, detail + " and the queue wait timed out. Edit the prompt to start a new model request."),
          status: "failed" as const,
          detail,
        };
      }
      if (error instanceof PoolHttpError) {
        const detail = error.status === 429
          ? "Configured model providers are rate limited"
          : `Configured model providers became unavailable (last HTTP ${error.status || "network"})`;
        return {
          entry,
          result: notice(step, detail + ". Edit the prompt to start a new model request."),
          status: "failed" as const,
          detail,
        };
      }
      if (error instanceof ProviderFailure) {
        // One format-repair retry, mirroring the Ollama recovery path,
        // when the dispatch budget still allows it.
        if (error.category === "format" && !repair && !repairRetried && dispatched < dispatchBudget) {
          return tryPool(true, true);
        }
        const details: Record<ProviderFailure["category"], string> = {
          "timed-out": "Model time limit reached",
          format: "Model output could not be validated",
          consent: "External model permission was withdrawn",
          unavailable: "Selected model service became unavailable",
        };
        const detail = details[error.category];
        return {
          entry,
          result: notice(step, detail + ". Edit the prompt to start a new model request."),
          status: error.category === "consent" ? "blocked" as const : "failed" as const,
          detail,
        };
      }
      throw error;
    }
  };

  let adapter: CodeProvider | null = job.modelCalls > 0 ? await selectCodeProvider(allowRemote, input) : null;
  if (!adapter) return tryPool(false);

  const recovery = await runProviderRecovery({
    initial: adapter,
    deadline,
    attempt: async (candidate, repair) => {
      // SM-04 Slice 1: one usage event per Ollama dispatch attempt.
      // Consent-blocked attempts never dispatch, so they record no
      // event; dispatched failures record usage null (unknown) unless
      // the provider reported measured counts before failing.
      const event: DispatchUsageEvent = {
        attemptIndex: 0,
        providerProfileId: candidate.entry.id,
        provider: candidate.entry.provider,
        model: candidate.entry.model,
        environment: candidate.entry.environment,
        repair,
        outcome: "failed",
        usage: null,
        inputChars: input.length,
      };
      let dispatched = false;
      try {
        const output = await dispatchCode(ownerId, candidate, input, repair, deadline,
          () => { dispatched = true; countedDispatch(); },
          (usage) => { event.usage = usage; });
        event.outcome = "complete";
        event.attemptIndex = usageEvents.length;
        usageEvents.push(event);
        return output;
      } catch (error) {
        if (dispatched) {
          event.attemptIndex = usageEvents.length;
          usageEvents.push(event);
        }
        throw error;
      }
    },
    canFallback: async () => allowRemote && await permitsRemote(ownerId),
    selectFallback: (candidate) => selectCodeProvider(true, input, candidate.entry.id),
  });
  adapter = recovery.adapter;
  if (recovery.ok) {
    const result: TaskResult = { taskId: task.id, intent: task.intent, kind: "code", ...recovery.output };
    const detail = recovery.repair ? "Validated source after one format repair" : "Validated source returned by the selected model";
    return { entry: adapter.entry, result, status: "complete" as const, detail };
  }
  const failure = recovery.failure;
  // Consent withdrawal and deadline expiry do not fall through to the
  // pool; unavailable/format failures may, within the dispatch budget.
  if (failure === "unavailable" || failure === "format") {
    const pooled = await tryPool(failure === "format");
    if (pooled) return pooled;
  }

  const details: Record<ProviderFailure["category"], string> = {
    "timed-out": "Model time limit reached",
    format: "Model output could not be validated",
    consent: "External model permission was withdrawn",
    unavailable: "Selected model service became unavailable",
  };
  const detail = details[failure];
  return {
    entry: adapter.entry,
    result: notice(step, detail + ". Edit the prompt to start a new model request."),
    status: failure === "consent" ? "blocked" as const : "failed" as const,
    detail,
  };
}

async function produce(job: Reservation, onDispatch: () => void, usageEvents: DispatchUsageEvent[]) {
  const { plan, ownerId, manual } = job;
  const trace: RouteTrace = emptyTrace(manual);
  if (job.repairedPlan) trace.repairedPlan = true;
  if (job.revisionOf) trace.revisionOf = job.revisionOf;
  const deadline = Date.now() + 44_000;
  if (!plan.length) return { results: [] as TaskResult[], trace, answer: clarify };

  type StepOutput = { result: TaskResult; trace: TraceStep };
  const runStep = async (step: PlannedStep, completed: ReadonlyMap<string, StepOutput>): Promise<StepOutput> => {
    const { task, input } = step;
    const start = performance.now();
    let status: TraceStep["status"] = "complete";
    let profile = "nexus-gateway@" + registryVersion;
    let provider = "Nexus Gateway";
    let model: string | undefined;
    let detail: string;
    let result: TaskResult;
    const dependencyFailed = task.dependsOn.some((id) => {
      const dependency = completed.get(id);
      return !dependency || ["blocked", "failed"].includes(dependency.trace.status);
    });

    try {
      if (dependencyFailed) {
        status = "blocked";
        detail = "A prerequisite was blocked";
        result = notice(step, "This step needs a completed result from a previous task.");
      } else if (task.intent === "document") {
        const lookup = await documentResult(ownerId, step);
        result = lookup.result;
        provider = "PostgreSQL";
        profile = "hybrid-bm25-ngram-v2@" + registryVersion;
        model = "Hybrid BM25 + local hashed-vector index (not MiniLM/Chroma)";
        status = lookup.allowed ? "complete" : "blocked";
        detail = lookup.allowed ? "Checked your private document index" : "Document indexing consent is required";
      } else if (task.intent !== "code") {
        status = "blocked";
        const service = task.intent === "search" ? "search" : "media";
        detail = `No eligible ${service} provider`;
        result = notice(step, task.intent === "search" ? "Web research is unavailable. No search provider is active." : "Media generation is unavailable. No media provider is active.");
      } else {
        const generated = await produceCode(job, step, deadline, onDispatch, usageEvents);
        if (generated) {
          const { entry } = generated;
          provider = entry.provider;
          model = entry.model;
          profile = `${entry.id}@${entry.version}`;
          status = generated.status;
          result = generated.result;
          detail = entry.environment === "external" && !entry.id.startsWith("pool-") && entry.id !== "provider-pool"
            ? `External fallback. ${generated.detail}`
            : generated.detail;
        } else if (localMode && !hasConfiguredModel(job.allowRemote)) {
          status = "preview";
          detail = "Selected a local language example";
          model = "Curated examples";
          profile = "nexus-local-preview@1.0.0";
          result = { ...notice(step, "Local code example"), ...renderLocalExample(input), kind: "code" };
        } else {
          status = "blocked";
          detail = "No eligible coding model";
          result = notice(step, "No configured coding model is available within your provider preferences and prompt limit.");
        }
      }
    } catch {
      // Isolate unexpected step failures: independent steps still complete,
      // dependents observe the failed trace status and block.
      status = "failed";
      detail = "This step could not be completed";
      result = notice(step, "This step could not be completed. Edit the prompt to try again.");
    }

    return {
      result,
      trace: { ...task, provider, profile, model, status, durationMs: Math.round(performance.now() - start), detail },
    };
  };

  // Independent steps dispatch in parallel; dependent steps wait for their
  // prerequisites. Outputs stay in plan order for trace, answer and SSE.
  const outputs = await runPlanSteps(plan, runStep);
  trace.steps = outputs.map((output) => output.trace);
  const results = outputs.map((output) => output.result);

  const answer = results.map((result) => (results.length > 1 ? `${result.intent[0].toUpperCase()}${result.intent.slice(1)}\n` : "") + summarizeResult(result)).join("\n\n");
  const expanded = results.flatMap((result): TaskResult[] => {
    if (result.kind !== "evidence") return [result];
    return [result, {
      taskId: result.taskId, intent: result.intent, kind: "artifact", summary: "Download evidence",
      file: {
        name: `nexus-${result.taskId}-evidence.txt`,
        text: `${result.source.name}\nDocument reference ${result.source.id}${result.source.chunkId ? `\nChunk reference ${result.source.chunkId}` : ""}\n\n${result.source.excerpt}\n`,
      },
    }];
  });
  return { trace, results: expanded, answer };
}

export async function finishTurn(job: Reservation) {
  const { ownerId, threadId, requestId, prompt } = job;
  let callsUsed = 0;
  const usageEvents: DispatchUsageEvent[] = [];
  try {
    const output = await produce(job, () => { callsUsed++; }, usageEvents);
    return await forOwner(ownerId, async (sql) => {
      const updated = await sql.query(`
        UPDATE nexus.threads SET revision = revision + 1, updated_at = now()
        WHERE owner_id = $1 AND id = $2 AND NOT archived RETURNING id
      `, [ownerId, threadId]);
      if (!updated.length) throw new HttpError(409, "The conversation was archived while this response was running.");
      const [turn] = await sql.query<Turn>(`
        INSERT INTO nexus.turns (owner_id, thread_id, request_id, prompt, answer, trace, results)
        VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)
        RETURNING request_id, prompt, answer, trace, results, created_at
      `, [ownerId, threadId, requestId, prompt, output.answer, JSON.stringify(output.trace), JSON.stringify(output.results)]);
      // SM-04 Slice 1: persist measured per-dispatch token usage.
      // No-op until an admin applies the hosted migration.
      await recordUsageEvents(sql, ownerId, threadId, requestId, usageEvents);
      // SM-04 Slice 4: calibrate the SM-03 estimate from measured
      // usage (interface unchanged; chars/4 fallback when data is
      // thin or the migration is not applied yet).
      const monitor = await readCalibratedTokenMonitor(sql, ownerId);
      // SM-02/SM-03: record exact facts for this turn and refresh the
      // thread SSO past the 80% token-budget trigger. No-op until the
      // memory migration is applied (see hasMemoryTables).
      await recordTurnMemory(sql, {
        ownerId, threadId, requestId, prompt, answer: output.answer, monitor,
      });
      await sql.query("UPDATE nexus.turn_jobs SET state = 'complete', model_calls = $4 WHERE owner_id = $1 AND thread_id = $2 AND request_id = $3", [ownerId, threadId, requestId, callsUsed]);
      return turn;
    });
  } catch (error) {
    const publicMessage = error instanceof HttpError ? error.message : "This response could not be saved. Edit the prompt and try again.";
    await forOwner(ownerId, async (sql) => {
      await sql.query(`
        UPDATE nexus.turn_jobs SET state = 'failed', error = $4, model_calls = $5
        WHERE owner_id = $1 AND thread_id = $2 AND request_id = $3 AND state = 'running'
      `, [ownerId, threadId, requestId, publicMessage, callsUsed]);
      // Best-effort: tokens consumed by dispatched attempts still count
      // even when the turn itself could not be saved.
      await recordUsageEvents(sql, ownerId, threadId, requestId, usageEvents);
    }).catch(() => null);
    throw new HttpError(503, publicMessage);
  }
}

export function streamTurn(completion: Promise<Turn>, signal: AbortSignal) {
  const encoding = new TextEncoder();
  let index = 0;
  let stopped = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const stop = () => { stopped = true; clearInterval(heartbeat); };
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const frame = (name: string, data: unknown) => {
        if (!stopped && !signal.aborted) controller.enqueue(encoding.encode(`id: ${++index}\nevent: ${name}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      heartbeat = setInterval(() => {
        if (!stopped && !signal.aborted && (controller.desiredSize ?? 0) > 0) {
          controller.enqueue(encoding.encode(": processing\n\n"));
        }
      }, 4000);
      try {
        const { answer, results, ...metadata } = await completion;
        clearInterval(heartbeat);
        frame("turn", metadata);
        for (const step of metadata.trace.steps) frame("trace", step);
        const points = Array.from(answer);
        for (let i = 0; !stopped && !signal.aborted && i < points.length; i += 256) {
          frame("delta", { text: points.slice(i, i + 256).join("") });
        }
        if (results) frame("results", results);
        frame("done", { requestId: metadata.request_id });
      } catch (error) {
        frame("error", { message: error instanceof HttpError ? error.message : "The response could not be streamed." });
      } finally {
        if (!stopped) controller.close();
        stop();
      }
    },
    cancel: stop,
  });
  return new Response(stream, { headers: {
    "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store, no-transform",
    "X-Accel-Buffering": "no", "X-Content-Type-Options": "nosniff",
  } });
}
