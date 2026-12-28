import type { DocumentRecord, TraceStep, Turn } from "./types";

/**
 * UI-03 live-state labels for the workspace inspector.
 * Pure formatting over real trace/document data only — nothing here
 * invents a status, count, or location that the server did not send.
 */

export function liveStateLabel(busy: boolean, latest?: Turn): string {
  if (busy) return "Processing";
  if (latest) return "Saved";
  return "Waiting for a prompt";
}

export function traceStepLabel(step: TraceStep): string {
  const parts: string[] = [step.intent, step.status];
  if (step.provider) parts.push(step.model ? `${step.provider} · ${step.model}` : step.provider);
  if (step.durationMs > 0) parts.push(`${step.durationMs} ms`);
  return parts.join(" · ");
}

export function documentStateLabel(item: DocumentRecord): string {
  const state = item.state === "deleted" ? "Removed"
    : item.state === "deleting" ? "Removing"
    : item.indexed ? "Indexed" : "Stored";
  if (typeof item.chunk_count === "number" && item.chunk_count > 0) {
    return `${state} · ${item.chunk_count} ${item.chunk_count === 1 ? "chunk" : "chunks"}`;
  }
  return state;
}

export function evidenceProvenanceLabel(source: {
  location?: { section: string | null; line: number };
  chunkId?: string;
  score?: number;
}): string {
  const parts: string[] = [];
  if (source.location?.section) parts.push(source.location.section);
  if (source.location && source.location.line > 0) parts.push(`line ${source.location.line}`);
  if (source.chunkId) parts.push(`chunk ${source.chunkId}`);
  if (typeof source.score === "number") parts.push(`score ${source.score.toFixed(2)}`);
  return parts.length ? parts.join(" · ") : "Location not recorded";
}
