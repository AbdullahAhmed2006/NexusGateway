import type { RouteTrace } from "../types";

// NFR-05 observable diagnostics: summarise a route trace without prompt,
// answer, document content, credentials, or provider secrets.
export function summarizeTrace(trace: RouteTrace) {
  const counts = { preview: 0, complete: 0, blocked: 0, failed: 0 };
  let totalDurationMs = 0;
  for (const step of trace.steps) {
    counts[step.status] += 1;
    totalDurationMs += Math.max(0, step.durationMs || 0);
  }
  return {
    version: trace.version,
    manual: trace.manual,
    repairedPlan: trace.repairedPlan === true,
    stepCount: trace.steps.length,
    counts,
    totalDurationMs,
    providers: [...new Set(trace.steps.map((step) => step.provider).filter(Boolean))],
    models: [...new Set(trace.steps.map((step) => step.model).filter(Boolean))],
    slowestStepMs: trace.steps.reduce((max, step) => Math.max(max, step.durationMs || 0), 0),
  };
}

export function percentile(values: number[], ratio: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(ratio * sorted.length) - 1));
  return sorted[index];
}
