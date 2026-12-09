import type { Intent, RouteTrace, TaskResult, TraceStep, Turn } from "../types";
import { currentConsents, lockOwner } from "./consent";
import { digest } from "./credentials";
import { forOwner } from "./db";
import type { Sql } from "./db";
import { HttpError } from "./http";
import { modelCallsPerDay, permitsRemote, readRoutingPreference } from "./provider-policy";
import { generateCode, hasConfiguredModel, ProviderFailure, selectCodeProvider } from "./providers";
import { emptyTrace, planPrompt, registryVersion, renderLocalExample, validatePlan } from "./routing";
import { localMode } from "./settings";

type PlannedStep = ReturnType<typeof planPrompt>[number];
type Reservation = {
  ownerId: string;
  threadId: string;
  requestId: string;
  prompt: string;
  manual: Intent | null;
  plan: PlannedStep[];
  allowRemote: boolean;
  modelCalls: number;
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
    const [source] = await sql.query<{ id: string; name: string; excerpt: string }>(`
      SELECT id, name, substring(content from greatest(1,
        strpos(lower(content), lower(split_part($2, ' ', 1))) - 70
      ) for 500) AS excerpt
      FROM nexus.documents
      WHERE owner_id = $1 AND search_index @@ plainto_tsquery('simple', $2)
      ORDER BY ts_rank(search_index, plainto_tsquery('simple', $2)) DESC, created_at DESC LIMIT 1
    `, [ownerId, query]);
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

export async function reserveTurn(ownerId: string, threadId: string, requestId: string, prompt: string, manual: Intent | null) {
  const plan = planPrompt(prompt, manual);
  if (!validatePlan(plan.map(({ task }) => task))) throw new HttpError(422, "Use up to eight ordered tasks with supported dependencies.");
  const requestDigest = await digest("turn request", JSON.stringify([prompt, manual]));
  return forOwner(ownerId, async (sql): Promise<{ turn: Turn } | { reservation: Reservation }> => {
    await lockOwner(sql, ownerId);
    const thread = await sql.query("SELECT id FROM nexus.threads WHERE owner_id = $1 AND id = $2 AND NOT archived FOR UPDATE", [ownerId, threadId]);
    if (!thread.length) throw new HttpError(404, "This conversation was not found.");
    const existing = await findTurn(sql, ownerId, threadId, requestId);
    if (existing) {
      if (existing.prompt !== prompt || existing.trace.manual !== manual) {
        throw new HttpError(409, "This request ID already belongs to a different prompt.");
      }
      return { turn: existing };
    }

    const [job] = await sql.query<{ request_digest: string; state: string; error: string | null; fresh: boolean }>(`
      SELECT request_digest, state, error, created_at > now() - interval '90 seconds' AS fresh
      FROM nexus.turn_jobs WHERE owner_id = $1 AND thread_id = $2 AND request_id = $3
    `, [ownerId, threadId, requestId]);
    if (job) {
      if (job.request_digest !== requestDigest) throw new HttpError(409, "This request ID already belongs to a different prompt.");
      if (job.state === "running" && job.fresh) throw new HttpError(409, "This response is still processing. Retry shortly to recover it.");
      throw new HttpError(409, job.error ?? "This response could not be recovered. Edit the prompt to start a new request.");
    }

    const preference = await readRoutingPreference(sql, ownerId);
    const codeTasks = plan.filter(({ task, input }) => task.intent === "code" && input.length <= 3500).length;
    const modelCalls = hasConfiguredModel(preference.allow_remote) ? codeTasks * 2 : 0;
    if (modelCalls) {
      const [limit] = await sql.query<{ total: number }>(`
        SELECT coalesce(sum(model_calls), 0)::int AS total FROM nexus.turn_jobs
        WHERE owner_id = $1 AND created_at > now() - interval '1 day'
      `, [ownerId]);
      if (limit.total + modelCalls > modelCallsPerDay) throw new HttpError(429, "Your model request allowance has been reached. Try again later.");
    }
    await sql.query(`
      INSERT INTO nexus.turn_jobs (owner_id, thread_id, request_id, request_digest, state, model_calls)
      VALUES ($1, $2, $3, $4, 'running', $5)
    `, [ownerId, threadId, requestId, requestDigest, modelCalls]);
    return { reservation: { ownerId, threadId, requestId, prompt, manual, plan, allowRemote: preference.allow_remote, modelCalls } };
  });
}

async function produce(job: Reservation) {
  const { plan, ownerId, manual } = job;
  const trace: RouteTrace = emptyTrace(manual);
  const results: TaskResult[] = [];
  const deadline = Date.now() + 44_000;
  if (!plan.length) return { results, trace, answer: clarify };

  for (const step of plan) {
    const { task, input } = step;
    const start = performance.now();
    let status: TraceStep["status"] = "complete";
    let profile = "nexus-gateway@" + registryVersion;
    let provider = "Nexus Gateway";
    let model: string | undefined;
    let detail: string;
    let result: TaskResult;
    const dependencyFailed = task.dependsOn.some((id) => trace.steps.some((item) => item.id === id && ["blocked", "failed"].includes(item.status)));

    if (dependencyFailed) {
      status = "blocked";
      detail = "A prerequisite was blocked";
      result = notice(step, "This step needs a completed result from a previous task.");
    } else if (task.intent === "document") {
      const lookup = await documentResult(ownerId, step);
      result = lookup.result;
      provider = "PostgreSQL";
      profile = "postgres-document-index@" + registryVersion;
      model = "Term index";
      status = lookup.allowed ? "complete" : "blocked";
      detail = lookup.allowed ? "Checked your private document index" : "Document indexing consent is required";
    } else if (task.intent !== "code") {
      status = "blocked";
      const service = task.intent === "search" ? "search" : "media";
      detail = `No eligible ${service} provider`;
      result = notice(step, task.intent === "search" ? "Web research is unavailable. No search provider is active." : "Media generation is unavailable. No media provider is active.");
    } else {
      const adapter = job.modelCalls ? await selectCodeProvider(job.allowRemote, input) : null;
      const canSend = adapter && (adapter.entry.environment !== "external" || await permitsRemote(ownerId));
      if (adapter && canSend) {
        provider = adapter.entry.provider;
        model = adapter.entry.model;
        profile = `${adapter.entry.id}@${adapter.entry.version}`;
        let repaired = false;
        try {
          let output;
          try { output = await generateCode(adapter, input, false, deadline); }
          catch (error) {
            if (!(error instanceof ProviderFailure) || error.category !== "format") throw error;
            if (adapter.entry.environment === "external" && !await permitsRemote(ownerId)) throw new ProviderFailure("unavailable");
            repaired = true;
            output = await generateCode(adapter, input, true, deadline);
          }
          result = { taskId: task.id, intent: task.intent, kind: "code", ...output };
          detail = repaired ? "Validated source after one format repair" : "Validated source returned by the selected model";
        } catch (error) {
          if (!(error instanceof ProviderFailure)) throw error;
          status = "failed";
          detail = error.category === "timed-out" ? "Model time limit reached" : error.category === "format" ? "Model output could not be validated" : "Selected model service became unavailable";
          result = notice(step, detail + ". Edit the prompt to start a new model request.");
        }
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

    trace.steps.push({ ...task, provider, profile, model, status, durationMs: Math.round(performance.now() - start), detail });
    results.push(result);
  }

  const answer = results.map((result) => (results.length > 1 ? `${result.intent[0].toUpperCase()}${result.intent.slice(1)}\n` : "") + summarizeResult(result)).join("\n\n");
  return { trace, results, answer };
}

export async function finishTurn(job: Reservation) {
  const { ownerId, threadId, requestId, prompt } = job;
  try {
    const output = await produce(job);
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
      await sql.query("UPDATE nexus.turn_jobs SET state = 'complete' WHERE owner_id = $1 AND thread_id = $2 AND request_id = $3", [ownerId, threadId, requestId]);
      return turn;
    });
  } catch (error) {
    const publicMessage = error instanceof HttpError ? error.message : "This response could not be saved. Edit the prompt and try again.";
    await forOwner(ownerId, (sql) => sql.query(`
      UPDATE nexus.turn_jobs SET state = 'failed', error = $4 WHERE owner_id = $1 AND thread_id = $2 AND request_id = $3 AND state = 'running'
    `, [ownerId, threadId, requestId, publicMessage])).catch(() => null);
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
