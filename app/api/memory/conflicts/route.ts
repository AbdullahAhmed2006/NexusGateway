import { forOwner } from "@/src/lib/server/db";
import { body, handle, HttpError, privateJson, sameOrigin, text, uuid } from "@/src/lib/server/http";
import {
  hasMemoryTables, listFactConflicts, resolveFactConflict, type ConflictChoice,
} from "@/src/lib/server/memory";
import { requireSession } from "@/src/lib/server/session";

export const dynamic = "force-dynamic";

/** SM-09: surface and resolve contradictions between memory facts. */
export function GET(request: Request) {
  return handle(async () => {
    const { owner_id: ownerId } = await requireSession();
    const threadId = new URL(request.url).searchParams.get("threadId");
    if (threadId !== null && !uuid(threadId)) {
      throw new HttpError(400, "Choose a conversation.");
    }
    return privateJson(await forOwner(ownerId, async (sql) => {
      if (!(await hasMemoryTables(sql))) return { available: false, conflicts: [] };
      return {
        available: true,
        conflicts: await listFactConflicts(sql, ownerId, threadId ?? undefined),
      };
    }));
  });
}

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const { owner_id: ownerId } = await requireSession();
    const input = await body(request);
    const existingFactId = text(input.existingFactId, 80);
    const incomingFactId = text(input.incomingFactId, 80);
    const choice = input.choice as ConflictChoice;
    if (!existingFactId || !incomingFactId
      || !["keep-existing", "accept-incoming"].includes(choice)) {
      throw new HttpError(400, "Choose a conflict and how to resolve it.");
    }
    const result = await forOwner(ownerId, async (sql) => {
      if (!(await hasMemoryTables(sql))) {
        throw new HttpError(409, "Conflict resolution is not available yet. Apply the memory migration first.");
      }
      return resolveFactConflict(sql, ownerId, existingFactId, incomingFactId, choice);
    });
    if (!result.ok) {
      if (result.reason === "not-found") {
        throw new HttpError(404, "One of those facts was not found in your memory.");
      }
      if (result.reason === "terminal") {
        throw new HttpError(409, "That conflict was already resolved.");
      }
      throw new HttpError(400, "Those facts do not contradict each other.");
    }
    return privateJson({ choice: result.choice, fact: result.fact });
  });
}
