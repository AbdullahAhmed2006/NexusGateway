import { createTurn, streamTurn } from "@/src/lib/server/chat";
import { body, handle, HttpError, sameOrigin, uuid } from "@/src/lib/server/http";
import { isIntent, modelRegistry } from "@/src/lib/server/routing";
import { requireSession } from "@/src/lib/server/session";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    sameOrigin(request);
    const { owner_id: ownerId } = await requireSession();
    const { id } = await params;
    if (!uuid(id)) throw new HttpError(404, "This conversation was not found.");
    const input = await body(request);
    if (!uuid(input.requestId)) throw new HttpError(400, "A request ID is required.");
    const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
    const max = modelRegistry.find((entry) => entry.active)!.inputCharacters;
    if (!prompt || prompt.length > max) throw new HttpError(400, `Enter a prompt between 1 and ${max} characters.`);
    const manual = input.intent ?? null;
    if (manual !== null && !isIntent(manual)) throw new HttpError(400, "Choose a supported intent.");
    return streamTurn(await createTurn(ownerId, id, input.requestId, prompt, manual), request.signal);
  });
}
