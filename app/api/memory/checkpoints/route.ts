import { forOwner } from "@/src/lib/server/db";
import { body, handle, HttpError, privateJson, sameOrigin, text, uuid } from "@/src/lib/server/http";
import {
  createCheckpoint, deleteCheckpoint, hasCheckpointTable, hasMemoryTables,
  listCheckpoints, restoreCheckpoint,
} from "@/src/lib/server/memory";
import { requireSession } from "@/src/lib/server/session";

export const dynamic = "force-dynamic";

/** SM-08: owner-scoped memory checkpoints (snapshot list/create/restore). */
export function GET(request: Request) {
  return handle(async () => {
    const { owner_id: ownerId } = await requireSession();
    const threadId = new URL(request.url).searchParams.get("threadId");
    if (threadId !== null && !uuid(threadId)) {
      throw new HttpError(400, "Choose a conversation.");
    }
    return privateJson(await forOwner(ownerId, async (sql) => {
      if (!(await hasCheckpointTable(sql))) return { available: false, checkpoints: [] };
      return {
        available: true,
        checkpoints: await listCheckpoints(sql, ownerId, threadId ?? undefined),
      };
    }));
  });
}

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const { owner_id: ownerId } = await requireSession();
    const input = await body(request);
    const action = text(input.action, 20);
    if (!["create", "restore", "delete"].includes(action)) {
      throw new HttpError(400, "Choose a checkpoint action.");
    }
    const result = await forOwner(ownerId, async (sql) => {
      if (!(await hasMemoryTables(sql)) || !(await hasCheckpointTable(sql))) {
        throw new HttpError(409, "Checkpoints are not available yet. Apply the memory migrations first.");
      }
      if (action === "create") {
        if (!uuid(input.threadId)) throw new HttpError(400, "Choose a conversation.");
        const checkpoint = await createCheckpoint(
          sql, ownerId, input.threadId, text(input.label, 100),
        );
        if (!checkpoint) throw new HttpError(404, "This conversation was not found.");
        return { checkpoint };
      }
      if (!uuid(input.checkpointId)) throw new HttpError(400, "Choose a checkpoint.");
      if (action === "restore") {
        const restored = await restoreCheckpoint(sql, ownerId, input.checkpointId);
        if (!restored) throw new HttpError(404, "That checkpoint was not found in your memory.");
        return { restored };
      }
      if (!(await deleteCheckpoint(sql, ownerId, input.checkpointId))) {
        throw new HttpError(404, "That checkpoint was not found in your memory.");
      }
      return { deleted: true };
    });
    return privateJson(result, { status: action === "create" ? 201 : 200 });
  });
}
