import { after } from "next/server";
import { finishTurn, reserveTurn, streamTurn } from "@/src/lib/server/chat";
import { body, handle, HttpError, sameOrigin, uuid } from "@/src/lib/server/http";
import { isIntent, maximumPromptLength } from "@/src/lib/server/routing";
import { requireSession } from "@/src/lib/server/session";

export const maxDuration = 60;

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    sameOrigin(request);
    const { owner_id: ownerId } = await requireSession();
    const { id } = await params;
    if (!uuid(id)) throw new HttpError(404, "This conversation was not found.");
    const input = await body(request);
    if (!uuid(input.requestId)) throw new HttpError(400, "A request ID is required.");
    const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
    const max = maximumPromptLength;
    if (!prompt || prompt.length > max) throw new HttpError(400, `Enter a prompt between 1 and ${max} characters.`);
    const revisionOf = input.revisionOf ?? null;
    if (revisionOf !== null && (!uuid(revisionOf) || revisionOf === input.requestId)) {
      throw new HttpError(400, "A revision must reference a different saved prompt.");
    }
    const manual = input.intent ?? null;
    if (manual !== null && !isIntent(manual)) throw new HttpError(400, "Choose a supported intent.");
    const result = await reserveTurn(ownerId, id, input.requestId, prompt, manual, revisionOf);
    if ("turn" in result) return streamTurn(Promise.resolve(result.turn), request.signal);
    const completion = finishTurn(result.reservation);
    after(async () => { await completion.catch(() => null); });
    return streamTurn(completion, request.signal);
  });
}
