import { consentPurposes, currentConsents, lockOwner, policyVersion } from "@/src/lib/server/consent";
import { forOwner } from "@/src/lib/server/db";
import { deleteDocumentChunks, hasDocumentChunks } from "@/src/lib/server/document-index";
import { body, handle, HttpError, privateJson, sameOrigin } from "@/src/lib/server/http";
import { requireSession } from "@/src/lib/server/session";
import type { ConsentEvent, ConsentPurpose } from "@/src/lib/types";

export const dynamic = "force-dynamic";

export function GET() {
  return handle(async () => {
    const { owner_id: ownerId } = await requireSession();
    return privateJson(await forOwner(ownerId, async (sql) => ({
      version: policyVersion, current: await currentConsents(sql, ownerId),
      history: await sql.query<ConsentEvent>(`
        SELECT id::text, purpose, accepted, policy_version, created_at FROM nexus.consent_events e
        WHERE owner_id = $1 ORDER BY e.id DESC LIMIT 20
      `, [ownerId]),
    })));
  });
}

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const { owner_id: ownerId } = await requireSession();
    const input = await body(request);
    const purpose = input.purpose as ConsentPurpose;
    if (!consentPurposes.includes(purpose) || typeof input.accepted !== "boolean") {
      throw new HttpError(400, "Choose a processing purpose and a consent option.");
    }
    if (input.version !== policyVersion) throw new HttpError(409, "The policy was updated. Reload before saving your choice.");
    const event = await forOwner(ownerId, async (sql) => {
      await lockOwner(sql, ownerId);
      const current = await currentConsents(sql, ownerId);
      if (current[purpose]?.accepted === input.accepted) return current[purpose];
      const [next] = await sql.query<ConsentEvent>(`
        INSERT INTO nexus.consent_events (owner_id, purpose, accepted, policy_version)
        VALUES ($1, $2, $3, $4) RETURNING id::text, purpose, accepted, policy_version, created_at
      `, [ownerId, purpose, input.accepted, policyVersion]);
      if (purpose === "vectorization" && !input.accepted) {
        await sql.query("UPDATE nexus.documents SET search_index = NULL WHERE owner_id = $1", [ownerId]);
        if (await hasDocumentChunks(sql)) await deleteDocumentChunks(sql, ownerId);
      }
      return next;
    });
    return privateJson({ event });
  });
}
