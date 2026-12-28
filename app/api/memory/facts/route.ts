import { forOwner } from "@/src/lib/server/db";
import { body, handle, HttpError, privateJson, sameOrigin, text } from "@/src/lib/server/http";
import {
  hasMemoryTables, listOwnerFacts, reviewFact, type FactReviewAction,
} from "@/src/lib/server/memory";
import { requireSession } from "@/src/lib/server/session";

export const dynamic = "force-dynamic";

/** SM-07 (SCRUM-80): owner-scoped Tier 1 fact review. */
export function GET() {
  return handle(async () => {
    const { owner_id: ownerId } = await requireSession();
    return privateJson(await forOwner(ownerId, async (sql) => {
      if (!(await hasMemoryTables(sql))) return { available: false, facts: [] };
      return { available: true, facts: await listOwnerFacts(sql, ownerId) };
    }));
  });
}

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const { owner_id: ownerId } = await requireSession();
    const input = await body(request);
    const factId = text(input.factId, 80);
    const action = input.action as FactReviewAction;
    if (!factId || !["approve", "reject", "correct"].includes(action)) {
      throw new HttpError(400, "Choose a fact and a review action.");
    }
    const result = await forOwner(ownerId, async (sql) => {
      if (!(await hasMemoryTables(sql))) {
        throw new HttpError(409, "Memory review is not available yet. Apply the memory migration first.");
      }
      return reviewFact(sql, ownerId, factId, action, text(input.value, 300));
    });
    if (!result.ok) {
      if (result.reason === "not-found") throw new HttpError(404, "That fact was not found in your memory.");
      if (result.reason === "terminal") throw new HttpError(409, "That fact was already corrected or rejected.");
      if (result.reason === "unchanged") throw new HttpError(400, "The corrected value is the same as the current value.");
      throw new HttpError(400, "Enter a corrected value without passwords, tokens or other secrets.");
    }
    return privateJson({ fact: result.fact });
  });
}
