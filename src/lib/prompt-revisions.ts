import type { Turn } from "./types";

/**
 * SCRUM-86 prompt revisions: a revised prompt is a new turn whose trace
 * records `revisionOf` (the request_id of the saved turn it revises).
 * The original turn is never edited or deleted, so the history shown to
 * the user is exactly what was recorded — nothing is reconstructed.
 */

/** Depth of a turn in its revision chain (0 = original, 1 = first revision). */
export function revisionDepth(turns: readonly Turn[], turn: Turn): number {
  const byId = new Map(turns.map((item) => [item.request_id, item]));
  let depth = 0;
  let current: Turn | undefined = turn;
  const seen = new Set<string>();
  while (current?.trace.revisionOf && !seen.has(current.request_id)) {
    seen.add(current.request_id);
    depth += 1;
    current = byId.get(current.trace.revisionOf);
  }
  return depth;
}

/** Honest label for a revised turn, or null for an original prompt. */
export function revisionLabel(turns: readonly Turn[], turn: Turn): string | null {
  if (!turn.trace.revisionOf) return null;
  const depth = revisionDepth(turns, turn);
  return depth > 1
    ? `Revision ${depth} of an earlier prompt in this conversation`
    : "Revision of an earlier prompt in this conversation";
}
