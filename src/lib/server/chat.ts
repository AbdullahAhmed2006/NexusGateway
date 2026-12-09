import type { Intent, RouteTrace, TraceStep, Turn } from "../types";
import { currentConsents, lockOwner } from "./consent";
import { forOwner } from "./db";
import type { Sql } from "./db";
import { HttpError } from "./http";
import { emptyTrace, modelRegistry, planPreview, renderLocalExample, validatePlan } from "./routing";

const profile = modelRegistry.find((entry) => entry.active)!;
const clarify = "Which should Nexus plan for? Ask for a code example, a lookup in an uploaded document, web research, or a media brief.";

async function documentResult(sql: Sql, ownerId: string, input: string, allowed: boolean) {
  if (!allowed) return { status: "blocked" as const, answer: "Document matching is off. Enable document indexing in Privacy to use an uploaded document." };
  const query = input.match(/"([^"]+)"/)?.[1]
    || input.replace(/\b(?:the|a|an|for|about|my|in|find|look|up|document|docs|search|from|uploaded|what|is|was|show|me)\b/gi, " ").trim();
  if (!query) return { status: "preview" as const, answer: 'Add a term to look for, for example: Find "project deadline" in my document.' };
  const [doc] = await sql.query<{ name: string; excerpt: string }>(`
    SELECT name, left(content, 500) AS excerpt
    FROM nexus.documents
    WHERE owner_id = $1 AND search_index @@ plainto_tsquery('simple', $2)
    ORDER BY ts_rank(search_index, plainto_tsquery('simple', $2)) DESC, created_at DESC LIMIT 1
  `, [ownerId, query]);
  return {
    status: "preview" as const,
    answer: doc ? `Matched ${doc.name}.\n\n${doc.excerpt}` : "No indexed document matched that term.",
  };
}

async function outputFor(sql: Sql, ownerId: string, prompt: string, manual: Intent | null) {
  const plan = planPreview(prompt, manual);
  const trace: RouteTrace = emptyTrace(manual);
  if (!plan.length) return { answer: clarify, trace };
  if (!validatePlan(plan.map(({ task }) => task))) throw new HttpError(422, "This routing plan could not be validated.");
  const consent = plan.some(({ task }) => task.intent === "document") ? await currentConsents(sql, ownerId) : null;
  const chunks: string[] = [];
  for (const { task, input } of plan) {
    const started = performance.now();
    let status: TraceStep["status"] = "preview";
    let answer: string;
    let detail: string;
    if (task.dependsOn.some((id) => trace.steps.find((step) => step.id === id)?.status === "blocked")) {
      status = "blocked";
      answer = "This step is waiting for a prerequisite that could not run.";
      detail = "A prerequisite was blocked";
    } else if (task.intent === "code") {
      answer = `Local code example\n\n${renderLocalExample(input)}`;
      detail = "Selected a local language example";
    } else if (task.intent === "document") {
      const result = await documentResult(sql, ownerId, input, consent?.vectorization?.accepted === true);
      ({ status, answer } = result);
      detail = status === "blocked" ? "Document indexing consent is required" : "Checked the owner's local document index";
    } else if (task.intent === "search") {
      status = "blocked";
      answer = "Web research is unavailable. No search provider is active.";
      detail = "No eligible search provider";
    } else {
      status = "blocked";
      answer = "Media generation is unavailable. No media provider is active.";
      detail = "No eligible media provider";
    }
    trace.steps.push({ ...task, profile: `${profile.id}@${profile.version}`, provider: profile.provider,
      status, durationMs: Math.max(0, Math.round(performance.now() - started)), detail });
    chunks.push(plan.length > 1 ? `${task.intent[0].toUpperCase()}${task.intent.slice(1)}\n${answer}` : answer);
  }
  return { answer: chunks.join("\n\n"), trace };
}

export async function createTurn(ownerId: string, threadId: string, requestId: string, prompt: string, manual: Intent | null) {
  return forOwner(ownerId, async (sql) => {
    await lockOwner(sql, ownerId);
    const [thread] = await sql.query(
      "SELECT id FROM nexus.threads WHERE owner_id = $1 AND id = $2 AND NOT archived FOR UPDATE", [ownerId, threadId],
    );
    if (!thread) throw new HttpError(404, "This conversation was not found.");
    const [existing] = await sql.query<Turn>(`
      SELECT request_id, prompt, answer, trace, created_at FROM nexus.turns
      WHERE owner_id = $1 AND thread_id = $2 AND request_id = $3
    `, [ownerId, threadId, requestId]);
    if (existing) {
      if (existing.prompt !== prompt || existing.trace.manual !== manual) {
        throw new HttpError(409, "This request ID already belongs to a different prompt.");
      }
      return existing;
    }
    const output = await outputFor(sql, ownerId, prompt, manual);
    const [turn] = await sql.query<Turn>(`
      INSERT INTO nexus.turns (owner_id, thread_id, request_id, prompt, answer, trace)
      VALUES ($1, $2, $3, $4, $5, $6::jsonb)
      RETURNING request_id, prompt, answer, trace, created_at
    `, [ownerId, threadId, requestId, prompt, output.answer, JSON.stringify(output.trace)]);
    await sql.query("UPDATE nexus.threads SET revision = revision + 1, updated_at = now() WHERE owner_id = $1 AND id = $2", [ownerId, threadId]);
    return turn;
  });
}

export function streamTurn(turn: Turn, signal: AbortSignal) {
  const encoding = new TextEncoder();
  const { answer, ...metadata } = turn;
  const points = Array.from(answer);
  const frames: { name: string; data: unknown }[] = [
    { name: "turn", data: metadata },
    ...turn.trace.steps.map((step) => ({ name: "trace", data: step })),
    ...Array.from({ length: Math.ceil(points.length / 72) }, (_, i) => ({
      name: "delta", data: { text: points.slice(i * 72, (i + 1) * 72).join("") },
    })),
    { name: "done", data: { requestId: turn.request_id } },
  ];
  let index = 0;
  let stopped = false;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (index > 0) await new Promise((resolve) => setTimeout(resolve, 65));
      if (stopped) return;
      if (signal.aborted || index === frames.length) {
        controller.close();
        return;
      }
      const frame = frames[index++];
      controller.enqueue(encoding.encode(`id: ${index}\nevent: ${frame.name}\ndata: ${JSON.stringify(frame.data)}\n\n`));
    },
    cancel() { stopped = true; },
  });
  return new Response(stream, { headers: {
    "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store, no-transform",
    "X-Accel-Buffering": "no", "X-Content-Type-Options": "nosniff",
  } });
}
