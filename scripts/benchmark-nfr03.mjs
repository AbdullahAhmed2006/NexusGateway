import { pathToFileURL } from "node:url";
import {
  distillThread,
  extractExactFacts,
  renderMemoryContext,
} from "../src/lib/server/memory.ts";

// NFR-03 / SCRUM-99: deterministic long-conversation retention benchmark.
// 100 synthetic sessions x 35 turns. Each session plants exact facts early,
// adds distractors and a secret-context turn, changes model mid-session,
// then corrects one amount. Extraction/recall are measured against the
// planted values; failures are reported, not hidden. This benchmarks the
// deterministic SM-02/SM-03 memory slice only, not an LLM summariser.
export function runNfr03Benchmark({ sessions = 100, turnsPerSession = 35 } = {}) {
  const failures = [];
  let extractionExpected = 0;
  let extractionFound = 0;
  let recallExpected = 0;
  let recallFound = 0;
  let secretLeaks = 0;
  let staleCorrections = 0;

  for (let session = 0; session < sessions; session++) {
    const ownerId = `owner-${session}`;
    const threadId = `thread-${session}`;
    const ticket = `SCRUM-${100 + session}`;
    const oldAmount = `Rs ${1000 + session}`;
    const correctedAmount = `Rs ${2000 + session}`;
    const deadline = `${1 + (session % 28)} Jan 2027`;
    const path = `data/session-${session}/routing-dataset.jsonl`;
    const latency = `${200 + session}ms`;
    const secret = `secret${session}value`;
    const expected = [ticket, correctedAmount, deadline, path, latency];

    const turns = [];
    turns.push({
      role: "user", requestId: `s${session}-0`,
      text: `We decided ${ticket} must keep ${oldAmount} exact. The documentation deadline is ${deadline}. Dataset path is ${path}. Routing must stay under ${latency}.`,
    });
    turns.push({
      role: "assistant", requestId: `s${session}-1`,
      text: `Model gemma4:e4b noted ${ticket} and will continue.`,
    });
    turns.push({
      role: "user", requestId: `s${session}-2`,
      text: `Distractor: another team mentioned SCRUM-999 and Rs 999999 for a different project. The password is "${secret}".`,
    });
    for (let turn = 3; turn < turnsPerSession - 2; turn++) {
      turns.push({
        role: turn % 2 ? "assistant" : "user",
        requestId: `s${session}-${turn}`,
        text: turn === 17
          ? "Model changed to a different provider profile for this session; keep the same exact facts."
          : `Filler turn ${turn} for session ${session}: discuss general progress, risks, and next steps without changing the planted facts.`,
      });
    }
    turns.push({
      role: "user", requestId: `s${session}-correction`,
      text: `Correction: ${ticket} amount is ${correctedAmount}, not the earlier amount.`,
    });
    turns.push({
      role: "user", requestId: `s${session}-recall`,
      text: `What are the exact ticket, corrected amount, deadline, dataset path, and latency limit for ${ticket}?`,
    });

    const byId = new Map();
    for (const turn of turns) {
      for (const fact of extractExactFacts(ownerId, threadId, turn)) {
        const existing = byId.get(fact.factId);
        if (existing) existing.occurrenceCount += 1;
        else byId.set(fact.factId, { ...fact });
      }
    }
    const facts = [...byId.values()];
    const oldFact = facts.find((fact) => fact.value === oldAmount);
    const correctedFact = facts.find((fact) => fact.value === correctedAmount);
    const liveFacts = facts.map((fact) => {
      if (oldFact && fact.factId === oldFact.factId) return { ...fact, status: "corrected" };
      if (correctedFact && fact.factId === correctedFact.factId) {
        return { ...fact, status: "corrected", supersedesFactId: oldFact?.factId };
      }
      return fact;
    });

    const values = new Set(facts.map((fact) => fact.value));
    for (const value of expected) {
      extractionExpected += 1;
      if (values.has(value)) extractionFound += 1;
      else failures.push({ session, stage: "extraction", expected: value });
    }

    const state = distillThread(null, turns, liveFacts, "2026-12-28T00:00:00.000Z");
    const context = renderMemoryContext(liveFacts, state);
    for (const value of expected) {
      recallExpected += 1;
      if (context.includes(value)) recallFound += 1;
      else failures.push({ session, stage: "recall", expected: value });
    }
    if (context.includes(secret) || JSON.stringify(state).includes(secret)) {
      secretLeaks += 1;
      failures.push({ session, stage: "secret-leak", expected: "secret absent" });
    }
    if (context.includes(`number=${oldAmount}`)) {
      staleCorrections += 1;
      failures.push({ session, stage: "stale-correction", expected: `${oldAmount} superseded` });
    }
  }

  const ratio = (found, expected) => expected ? found / expected : 0;
  return {
    benchmark: "NFR-03 long-conversation retention",
    sessions,
    turnsPerSession,
    totalTurns: sessions * turnsPerSession,
    extraction: { found: extractionFound, expected: extractionExpected, accuracy: ratio(extractionFound, extractionExpected) },
    recall: { found: recallFound, expected: recallExpected, accuracy: ratio(recallFound, recallExpected) },
    secretLeaks,
    staleCorrections,
    failures: failures.slice(0, 20),
    failureCount: failures.length,
    limits: [
      "Synthetic deterministic sessions only",
      "Benchmarks SM-02/SM-03 extractive memory, not LLM summarisation",
      "Correction supersession is applied explicitly in the benchmark harness",
    ],
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(runNfr03Benchmark(), null, 2));
}
