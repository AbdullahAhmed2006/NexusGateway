import { createHash } from "node:crypto";
import type { Sql } from "./db";

/**
 * SM-02 / SM-03 two-tier memory foundation (SCRUM-79 + SCRUM-35,
 * SCRUM-81 + SCRUM-36).
 *
 * This is a deliberately small, honest first slice. There is no LLM
 * extraction or summarisation here yet:
 *
 * - Tier 1 (SM-02) extracts exact facts deterministically. Every stored
 *   value is a verbatim substring of its source turn, with provenance
 *   (owner, thread, request, role, character offsets), so extraction
 *   cannot invent a fact that was not present in the source. Facts carry
 *   a review status so Abdullah's SM-07 correction/approval flow can
 *   approve, correct (via `supersedesFactId`) or reject them later.
 * - Tier 2 (SM-03) distils a Structured State Object (SSO) extractively:
 *   summary, goals, decisions and open questions are sentences copied
 *   from the thread, and entities are Tier 1 fact values. Distillation
 *   runs when estimated usage reaches 80% of the token budget. Token
 *   estimation sits behind `TokenBudgetMonitor` so Umar's SM-04
 *   monitoring can replace the chars/4 estimate with real counts.
 *
 * Storage follows the VR-02 document-chunks pattern: owner-scoped
 * PostgreSQL tables with row-level security, detected before use so a
 * hosted deployment without the migration keeps the previous behaviour.
 */
export const memoryExtractorVersion = "exact-facts-v1";
export const memoryStateVersion = 1;
export const distillationThreshold = 0.8;
export const defaultTokenBudget = 8000;

export type FactKind = "identifier" | "number" | "date" | "name" | "decision" | "quoted" | "path";
export type FactStatus = "extracted" | "approved" | "corrected" | "rejected";
export type TurnRole = "user" | "assistant";

export type MemoryTurn = {
  role: TurnRole;
  text: string;
  requestId?: string | null;
};

export type ExactFact = {
  factId: string;
  ownerId: string;
  threadId: string;
  kind: FactKind;
  /** Verbatim substring of the source turn. Never paraphrased. */
  value: string;
  sourceRequestId: string | null;
  sourceRole: TurnRole;
  /** The sentence the value was found in, also verbatim. */
  sourceExcerpt: string;
  startOffset: number;
  endOffset: number;
  status: FactStatus;
  /** SM-07: a corrected fact points at the fact it replaces. */
  supersedesFactId: string | null;
  extractorVersion: string;
};

export type StructuredState = {
  version: typeof memoryStateVersion;
  summary: string;
  goals: string[];
  decisions: string[];
  openQuestions: string[];
  entities: string[];
  sourceFactIds: string[];
  distilledTurnCount: number;
  updatedAt: string;
};

/** SM-04 seam: replace the estimate with measured token counts. */
export type TokenBudgetMonitor = {
  budget: number;
  estimate(text: string): number;
};

export const defaultTokenMonitor: TokenBudgetMonitor = {
  budget: defaultTokenBudget,
  // Rough chars/4 heuristic, labelled as an estimate wherever reported.
  estimate: (text) => Math.ceil(text.length / 4),
};

function factId(ownerId: string, threadId: string, kind: FactKind, value: string): string {
  const digest = createHash("sha256")
    .update([ownerId, threadId, kind, value.toLowerCase()].join("\0"))
    .digest("hex")
    .slice(0, 24);
  return `fact-${digest}`;
}

type Sentence = { text: string; start: number };

function sentences(text: string): Sentence[] {
  const found: Sentence[] = [];
  for (const match of text.matchAll(/[^.!?\n]+[.!?]?/g)) {
    const raw = match[0];
    const trimmed = raw.trim();
    if (!trimmed) continue;
    found.push({ text: trimmed, start: (match.index ?? 0) + raw.indexOf(trimmed) });
  }
  return found;
}

function excerptFor(text: string, offset: number): string {
  const sentence = sentences(text).find(
    (item) => offset >= item.start && offset < item.start + item.text.length,
  );
  return (sentence?.text ?? text.slice(Math.max(0, offset - 80), offset + 80)).slice(0, 300);
}

const secretLike = /(password|secret|api[_ -]?key|access[_ -]?token|bearer\s)/i;
const secretContext = /\b(password|passwd|secret|api[_ -]?key|access[_ -]?token|auth[_ -]?token|token|bearer|credential|private[_ -]?key)\b/i;

function looksSecret(value: string): boolean {
  // Never persist credentials or long opaque blobs as "facts".
  return secretLike.test(value) || /^[A-Za-z0-9+/=_-]{40,}$/.test(value.trim());
}

function hasSecretContext(text: string): boolean {
  // A short value can still be a credential when its sentence says so,
  // e.g. password is "hunter2abc". Drop the whole context, not just
  // values that look secret on their own.
  return secretContext.test(text);
}

function isSafeMemoryText(text: string): boolean {
  return !looksSecret(text) && !hasSecretContext(text);
}

const patterns: Array<{ kind: FactKind; regex: RegExp; group?: number }> = [
  // Backtick-quoted technical identifiers, e.g. `syedhuzaifa62`, `npm ci`.
  { kind: "identifier", regex: /`([^`\n]{2,80})`/g, group: 1 },
  // Ticket/story keys and similar, e.g. SCRUM-79, SM-02.
  { kind: "identifier", regex: /\b[A-Z][A-Z0-9]{1,}[-_]\d+\b/g },
  // Repository-relative paths, e.g. data/ml01/routing-dataset.jsonl.
  { kind: "path", regex: /\b(?:[\w.-]+\/)+[\w.-]+\b/g },
  // ISO and written dates, kept exactly as written.
  { kind: "date", regex: /\b\d{4}-\d{2}-\d{2}\b/g },
  {
    kind: "date",
    regex: /\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}\b/g,
  },
  // Numbers only with a currency, percent or unit, so plain counts in
  // prose do not flood Tier 1. The unit is part of the verbatim value.
  {
    kind: "number",
    regex: /\b(?:Rs\.?|PKR|\$)\s?\d[\d,]*(?:\.\d+)?\b|\b\d[\d,]*(?:\.\d+)?\s?(?:%|ms|KB|MB|GB|tokens?|records?|SP|days?|seconds?|minutes?|hours?)\b/g,
  },
  // Explicitly introduced names only; no guessing at capitalised words.
  {
    kind: "name",
    regex: /\b(?:my name is|name is|team lead is|lead is|owner is|called)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})/g,
    group: 1,
  },
  { kind: "quoted", regex: /"([^"\n]{3,80})"/g, group: 1 },
];

const decisionPattern =
  /\b(decided|decision|agreed|approved|must not|will use|will not|deadline is|no direct pushes?)\b/i;

/**
 * Extract Tier 1 exact facts from one turn. Every returned value is a
 * verbatim substring of `turn.text` (enforced below), deduplicated by
 * kind + value within the turn.
 */
export function extractExactFacts(
  ownerId: string,
  threadId: string,
  turn: MemoryTurn,
): ExactFact[] {
  const facts = new Map<string, ExactFact>();
  const add = (kind: FactKind, value: string, offset: number) => {
    const clean = value.trim();
    if (!clean || looksSecret(clean)) return;
    // Grounding guard: refuse anything that is not literally in the source.
    const start = turn.text.indexOf(clean, Math.max(0, offset - 2));
    if (start < 0) return;
    const sourceExcerpt = excerptFor(turn.text, start);
    if (hasSecretContext(sourceExcerpt)) return;
    const key = `${kind}\0${clean.toLowerCase()}`;
    if (facts.has(key)) return;
    facts.set(key, {
      factId: factId(ownerId, threadId, kind, clean),
      ownerId,
      threadId,
      kind,
      value: clean,
      sourceRequestId: turn.requestId ?? null,
      sourceRole: turn.role,
      sourceExcerpt,
      startOffset: start,
      endOffset: start + clean.length,
      status: "extracted",
      supersedesFactId: null,
      extractorVersion: memoryExtractorVersion,
    });
  };

  for (const { kind, regex, group } of patterns) {
    for (const match of turn.text.matchAll(regex)) {
      const value = group ? match[group] : match[0];
      if (!value) continue;
      const within = group ? match[0].indexOf(value) : 0;
      add(kind, value, (match.index ?? 0) + Math.max(0, within));
    }
  }
  for (const sentence of sentences(turn.text)) {
    if (sentence.text.length <= 240 && decisionPattern.test(sentence.text)) {
      add("decision", sentence.text, sentence.start);
    }
  }
  return [...facts.values()].sort((a, b) => a.startOffset - b.startOffset);
}

function uniqueCapped(values: string[], cap: number): string[] {
  return [...new Set(
    values.map((value) => value.trim()).filter((value) => value && isSafeMemoryText(value)),
  )].slice(0, cap);
}

/**
 * Distil (or update) the Tier 2 Structured State Object. Extractive only:
 * every string comes from a thread sentence or a Tier 1 fact value.
 */
export function distillThread(
  previous: StructuredState | null,
  turns: MemoryTurn[],
  facts: ExactFact[],
  now = new Date().toISOString(),
): StructuredState {
  const safeFacts = facts.filter(
    (fact) => isSafeMemoryText(fact.value) && !hasSecretContext(fact.sourceExcerpt),
  );
  const userSentences = turns
    .filter((turn) => turn.role === "user")
    .flatMap((turn) => sentences(turn.text).map((sentence) => sentence.text))
    .filter(isSafeMemoryText);
  const allSentences = turns
    .flatMap((turn) => sentences(turn.text).map((sentence) => sentence.text))
    .filter(isSafeMemoryText);
  const decisions = uniqueCapped(
    [
      ...(previous?.decisions ?? []),
      ...safeFacts.filter((fact) => fact.kind === "decision").map((fact) => fact.value),
      ...allSentences.filter((sentence) => decisionPattern.test(sentence) && sentence.length <= 240),
    ],
    12,
  );
  const goals = uniqueCapped(
    [
      ...(previous?.goals ?? []),
      ...userSentences.filter(
        (sentence) => /\b(goal|need to|want to|build|implement|complete)\b/i.test(sentence)
          && sentence.length <= 240,
      ),
    ],
    8,
  );
  const openQuestions = uniqueCapped(
    [
      ...(previous?.openQuestions ?? []),
      ...userSentences.filter((sentence) => sentence.endsWith("?")),
    ],
    8,
  );
  const unsafeTexts = [
    previous?.summary ?? "",
    ...(previous?.goals ?? []),
    ...(previous?.decisions ?? []),
    ...(previous?.openQuestions ?? []),
    ...turns.flatMap((turn) => sentences(turn.text).map((sentence) => sentence.text)),
  ].filter(hasSecretContext);
  const entities = uniqueCapped(
    [
      ...(previous?.entities ?? []),
      ...safeFacts
        .filter((fact) => fact.kind === "identifier" || fact.kind === "name")
        .map((fact) => fact.value),
    ],
    20,
  ).filter((entity) => !unsafeTexts.some((text) => text.includes(entity)));
  const summaryParts = uniqueCapped(
    [
      ...(previous?.summary ? sentences(previous.summary).map((sentence) => sentence.text) : []),
      ...(userSentences[0] ? [userSentences[0]] : []),
      ...decisions,
    ],
    6,
  );
  return {
    version: memoryStateVersion,
    summary: summaryParts.join(" ").slice(0, 800),
    goals,
    decisions,
    openQuestions,
    entities,
    sourceFactIds: uniqueCapped(
      [...(previous?.sourceFactIds ?? []), ...safeFacts.map((fact) => fact.factId)],
      200,
    ),
    distilledTurnCount: turns.length,
    updatedAt: now,
  };
}

export type DistillationResult = {
  triggered: boolean;
  state: StructuredState | null;
  estimatedTokens: number;
  budget: number;
  ratio: number;
};

/** Run distillation only once usage reaches the 80% trigger. */
export function maybeDistill(
  previous: StructuredState | null,
  turns: MemoryTurn[],
  facts: ExactFact[],
  monitor: TokenBudgetMonitor = defaultTokenMonitor,
  now?: string,
): DistillationResult {
  const estimatedTokens = monitor.estimate(turns.map((turn) => turn.text).join("\n"));
  const ratio = monitor.budget > 0 ? estimatedTokens / monitor.budget : 0;
  const triggered = ratio >= distillationThreshold;
  return {
    triggered,
    state: triggered ? distillThread(previous, turns, facts, now) : previous,
    estimatedTokens,
    budget: monitor.budget,
    ratio: Number(ratio.toFixed(4)),
  };
}

/**
 * Render Tier 1 + Tier 2 as a bounded context block, so exact facts from
 * early turns survive verbatim into later turns. Rejected facts and facts
 * superseded by a correction are left out.
 */
export function renderMemoryContext(
  facts: ExactFact[],
  state: StructuredState | null,
  limit = 2000,
): string {
  const superseded = new Set(
    facts.map((fact) => fact.supersedesFactId).filter((id): id is string => Boolean(id)),
  );
  // SM-07: a corrected/rejected value must not leak back through a
  // longer fact (e.g. a decision sentence quoting the old value).
  const deadValues = facts
    .filter((fact) => fact.status === "rejected" || superseded.has(fact.factId)
      || (fact.status === "corrected" && !fact.supersedesFactId))
    .map((fact) => fact.value)
    .filter((value) => value.length >= 3);
  const carriesDeadValue = (text: string) =>
    deadValues.some((value) => text.includes(value));
  const live = facts.filter(
    (fact) => fact.status !== "rejected"
      && !(fact.status === "corrected" && !fact.supersedesFactId)
      && !superseded.has(fact.factId)
      && (Boolean(fact.supersedesFactId) || !carriesDeadValue(fact.value))
      && isSafeMemoryText(fact.value) && !hasSecretContext(fact.sourceExcerpt),
  );
  const lines: string[] = [];
  if (state?.summary && isSafeMemoryText(state.summary) && !carriesDeadValue(state.summary)) {
    lines.push(`Thread summary: ${state.summary}`);
  }
  const safeDecisions = (state?.decisions ?? [])
    .filter((decision) => isSafeMemoryText(decision) && !carriesDeadValue(decision));
  if (safeDecisions.length) lines.push(`Decisions: ${safeDecisions.join(" | ")}`);
  if (live.length) {
    lines.push(
      "Exact facts (verbatim): "
        + live.map((fact) => `${fact.kind}=${fact.value}`).join("; "),
    );
  }
  return lines.join("\n").slice(0, limit);
}

/**
 * The memory tables arrive in migration
 * 202612280004_memory_foundation.sql. Detect them (same pattern as the
 * VR-02 chunk table) so code deployed before the migration keeps the
 * previous behaviour instead of failing hosted chat routes.
 */
export async function hasMemoryTables(sql: Sql): Promise<boolean> {
  const rows = await sql.query<{ present: boolean }>(`
    SELECT (
      EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'nexus' AND table_name = 'memory_facts'
      ) AND EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'nexus' AND table_name = 'thread_state'
      )
    ) AS present
  `);
  return rows[0]?.present === true;
}

type FactRow = {
  fact_id: string;
  owner_id: string;
  thread_id: string;
  kind: FactKind;
  value: string;
  source_request_id: string | null;
  source_role: TurnRole;
  source_excerpt: string;
  start_offset: number;
  end_offset: number;
  status: FactStatus;
  supersedes_fact_id: string | null;
  extractor_version: string;
};

function rowToFact(row: FactRow): ExactFact {
  return {
    factId: row.fact_id,
    ownerId: row.owner_id,
    threadId: row.thread_id,
    kind: row.kind,
    value: row.value,
    sourceRequestId: row.source_request_id,
    sourceRole: row.source_role,
    sourceExcerpt: row.source_excerpt,
    startOffset: row.start_offset,
    endOffset: row.end_offset,
    status: row.status,
    supersedesFactId: row.supersedes_fact_id,
    extractorVersion: row.extractor_version,
  };
}

/** Owner-scoped Tier 1 + Tier 2 read for one thread. */
export async function loadThreadMemory(
  sql: Sql,
  ownerId: string,
  threadId: string,
): Promise<{ facts: ExactFact[]; state: StructuredState | null }> {
  const factRows = await sql.query<FactRow>(`
    SELECT fact_id, owner_id, thread_id, kind, value, source_request_id,
           source_role, source_excerpt, start_offset, end_offset, status,
           supersedes_fact_id, extractor_version
    FROM nexus.memory_facts
    WHERE owner_id = $1 AND thread_id = $2
    ORDER BY created_at, fact_id
  `, [ownerId, threadId]);
  const stateRows = await sql.query<{ sso: StructuredState }>(`
    SELECT sso FROM nexus.thread_state WHERE owner_id = $1 AND thread_id = $2
  `, [ownerId, threadId]);
  return {
    facts: factRows.map(rowToFact),
    state: stateRows[0]?.sso ?? null,
  };
}

/**
 * SM-07 seam: approve/reject a fact, or mark it corrected by a newer fact.
 * Scoped by owner, so one owner cannot change another owner's facts.
 * Returns false when no matching fact exists for this owner.
 */
export async function setFactStatus(
  sql: Sql,
  ownerId: string,
  factIdToUpdate: string,
  status: FactStatus,
  supersededByFactId?: string,
): Promise<boolean> {
  const rows = await sql.query<{ fact_id: string }>(`
    UPDATE nexus.memory_facts
    SET status = $3, updated_at = now()
    WHERE owner_id = $1 AND fact_id = $2
    RETURNING fact_id
  `, [ownerId, factIdToUpdate, status]);
  if (rows.length && supersededByFactId) {
    await sql.query(`
      UPDATE nexus.memory_facts
      SET supersedes_fact_id = $3, updated_at = now()
      WHERE owner_id = $1 AND fact_id = $2
    `, [ownerId, supersededByFactId, factIdToUpdate]);
  }
  return rows.length > 0;
}

/**
 * SM-07 fact correction and approval (SCRUM-80).
 *
 * The account owner reviews Tier 1 facts extracted from their threads:
 * approve keeps a fact, reject removes it from rendered memory context,
 * and correct replaces it with an owner-supplied value. A correction is
 * a new fact (status `approved`, extractor `user-correction-v1`) whose
 * `supersedesFactId` points at the original; the original is marked
 * `corrected` and kept for provenance, never edited in place. Corrected
 * and rejected facts are terminal. Corrections pass the same
 * secret-context filter as extraction, so a password or token can never
 * be stored through the review flow either.
 */
export const correctionExtractorVersion = "user-correction-v1";
export type FactReviewAction = "approve" | "reject" | "correct";
export type FactReviewResult =
  | { ok: true; fact: ExactFact }
  | { ok: false; reason: "not-found" | "terminal" | "invalid-value" | "unchanged" };

const factColumns = `fact_id, owner_id, thread_id, kind, value, source_request_id,
  source_role, source_excerpt, start_offset, end_offset, status,
  supersedes_fact_id, extractor_version`;

/** Owner-scoped fact list across threads, newest first. */
export async function listOwnerFacts(
  sql: Sql,
  ownerId: string,
  limit = 100,
): Promise<ExactFact[]> {
  const rows = await sql.query<FactRow>(`
    SELECT ${factColumns} FROM nexus.memory_facts
    WHERE owner_id = $1 ORDER BY created_at DESC, fact_id LIMIT $2
  `, [ownerId, Math.min(Math.max(limit, 1), 200)]);
  return rows.map(rowToFact);
}

async function findOwnerFact(sql: Sql, ownerId: string, id: string): Promise<ExactFact | null> {
  const rows = await sql.query<FactRow>(`
    SELECT ${factColumns} FROM nexus.memory_facts WHERE owner_id = $1 AND fact_id = $2
  `, [ownerId, id]);
  return rows[0] ? rowToFact(rows[0]) : null;
}

/** Apply one SM-07 review action to an owner's fact. */
export async function reviewFact(
  sql: Sql,
  ownerId: string,
  factIdToReview: string,
  action: FactReviewAction,
  correctedValue?: string,
): Promise<FactReviewResult> {
  const fact = await findOwnerFact(sql, ownerId, factIdToReview);
  if (!fact) return { ok: false, reason: "not-found" };
  if (fact.status === "corrected" || fact.status === "rejected") {
    return { ok: false, reason: "terminal" };
  }
  if (action === "approve" || action === "reject") {
    const status: FactStatus = action === "approve" ? "approved" : "rejected";
    await setFactStatus(sql, ownerId, fact.factId, status);
    return { ok: true, fact: { ...fact, status } };
  }
  const value = (correctedValue ?? "").trim();
  if (!value || value.length > 300 || !isSafeMemoryText(value)) {
    return { ok: false, reason: "invalid-value" };
  }
  if (value.toLowerCase() === fact.value.toLowerCase()) {
    return { ok: false, reason: "unchanged" };
  }
  const corrected: ExactFact = {
    factId: `fact-${createHash("sha256")
      .update([ownerId, fact.threadId, fact.kind, value.toLowerCase(), fact.factId].join("\0"))
      .digest("hex").slice(0, 24)}`,
    ownerId,
    threadId: fact.threadId,
    kind: fact.kind,
    value,
    sourceRequestId: fact.sourceRequestId,
    sourceRole: "user",
    sourceExcerpt: "Corrected by the account owner during fact review.",
    startOffset: 0,
    endOffset: value.length,
    status: "approved",
    supersedesFactId: fact.factId,
    extractorVersion: correctionExtractorVersion,
  };
  await sql.query(`
    INSERT INTO nexus.memory_facts
      (owner_id, thread_id, fact_id, kind, value, source_request_id,
       source_role, source_excerpt, start_offset, end_offset, status,
       supersedes_fact_id, extractor_version)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
    ON CONFLICT (owner_id, fact_id) DO UPDATE
      SET status = 'approved', supersedes_fact_id = EXCLUDED.supersedes_fact_id,
          updated_at = now()
  `, [
    corrected.ownerId, corrected.threadId, corrected.factId, corrected.kind,
    corrected.value, corrected.sourceRequestId, corrected.sourceRole,
    corrected.sourceExcerpt, corrected.startOffset, corrected.endOffset,
    corrected.status, corrected.supersedesFactId, corrected.extractorVersion,
  ]);
  await setFactStatus(sql, ownerId, fact.factId, "corrected");
  return { ok: true, fact: corrected };
}

export type RecordMemoryResult = {
  recorded: number;
  distilled: boolean;
  estimatedTokens: number;
  ratio: number;
};

/**
 * Record one completed turn into Tier 1 and, past the 80% trigger,
 * refresh the Tier 2 SSO from the whole thread. No-op (reported as
 * zero) when the memory migration has not been applied yet.
 */
export async function recordTurnMemory(
  sql: Sql,
  input: {
    ownerId: string;
    threadId: string;
    requestId: string;
    prompt: string;
    answer: string;
    monitor?: TokenBudgetMonitor;
  },
): Promise<RecordMemoryResult> {
  if (!(await hasMemoryTables(sql))) {
    return { recorded: 0, distilled: false, estimatedTokens: 0, ratio: 0 };
  }
  const facts = [
    ...extractExactFacts(input.ownerId, input.threadId, {
      role: "user", text: input.prompt, requestId: input.requestId,
    }),
    ...extractExactFacts(input.ownerId, input.threadId, {
      role: "assistant", text: input.answer, requestId: input.requestId,
    }),
  ];
  for (const fact of facts) {
    await sql.query(`
      INSERT INTO nexus.memory_facts
        (owner_id, thread_id, fact_id, kind, value, source_request_id,
         source_role, source_excerpt, start_offset, end_offset, status,
         supersedes_fact_id, extractor_version)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      ON CONFLICT (owner_id, fact_id) DO UPDATE
        SET occurrence_count = nexus.memory_facts.occurrence_count + 1,
            updated_at = now()
    `, [
      fact.ownerId, fact.threadId, fact.factId, fact.kind, fact.value,
      fact.sourceRequestId, fact.sourceRole, fact.sourceExcerpt,
      fact.startOffset, fact.endOffset, fact.status,
      fact.supersedesFactId, fact.extractorVersion,
    ]);
  }

  const turnRows = await sql.query<{ prompt: string; answer: string; request_id: string }>(`
    SELECT prompt, answer, request_id FROM nexus.turns
    WHERE owner_id = $1 AND thread_id = $2 ORDER BY seq
  `, [input.ownerId, input.threadId]);
  const turns: MemoryTurn[] = turnRows.flatMap((row) => [
    { role: "user" as const, text: row.prompt, requestId: row.request_id },
    { role: "assistant" as const, text: row.answer, requestId: row.request_id },
  ]);
  const existing = await loadThreadMemory(sql, input.ownerId, input.threadId);
  const result = maybeDistill(existing.state, turns, existing.facts, input.monitor);
  if (result.triggered && result.state) {
    await sql.query(`
      INSERT INTO nexus.thread_state
        (owner_id, thread_id, sso, state_version, estimated_tokens, token_budget)
      VALUES ($1, $2, $3::jsonb, $4, $5, $6)
      ON CONFLICT (owner_id, thread_id) DO UPDATE
        SET sso = EXCLUDED.sso,
            state_version = EXCLUDED.state_version,
            estimated_tokens = EXCLUDED.estimated_tokens,
            token_budget = EXCLUDED.token_budget,
            updated_at = now()
    `, [
      input.ownerId, input.threadId, JSON.stringify(result.state),
      memoryStateVersion, result.estimatedTokens, result.budget,
    ]);
  }
  return {
    recorded: facts.length,
    distilled: result.triggered,
    estimatedTokens: result.estimatedTokens,
    ratio: result.ratio,
  };
}
