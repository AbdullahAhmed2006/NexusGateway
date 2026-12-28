import { lockOwner } from "@/src/lib/server/consent";
import { forOwner } from "@/src/lib/server/db";
import { body, handle, HttpError, privateJson, sameOrigin } from "@/src/lib/server/http";
import { modelCallsPerDay, readRoutingPreference } from "@/src/lib/server/provider-policy";
import { getModelRegistry, poolSnapshot, remoteProviderKey } from "@/src/lib/server/providers";
import { requireSession } from "@/src/lib/server/session";
import { readTokenUsage } from "@/src/lib/server/token-usage";

export const dynamic = "force-dynamic";

export function GET() {
  return handle(async () => {
    const { owner_id: ownerId } = await requireSession();
    const [preference, tokenUsage, usage] = await forOwner(ownerId, async (sql) => [
      await readRoutingPreference(sql, ownerId),
      await readTokenUsage(sql, ownerId),
      (await sql.query<{ total: number }>(`
        SELECT coalesce(sum(model_calls), 0)::int AS total FROM nexus.turn_jobs
        WHERE owner_id = $1 AND created_at > now() - interval '1 day'
      `, [ownerId]))[0],
    ] as const);
    const providers = getModelRegistry().filter((entry) => entry.kind === "model").map(({ id, environment, provider, active }) => ({ id, environment, provider, active }));
    // Masked pool status only: key ids, load and cooldowns, never values.
    return privateJson({ preference, providers, pool: poolSnapshot(), callsReserved: usage.total, dailyLimit: modelCallsPerDay, tokenUsage });
  });
}

export function PATCH(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const { owner_id: ownerId } = await requireSession();
    const input = await body(request);
    if (typeof input.allowRemote !== "boolean") throw new HttpError(400, "Choose whether to permit the configured remote provider.");
    const key = input.allowRemote ? remoteProviderKey() : null;
    if (input.allowRemote && !key) throw new HttpError(409, "An external model is unavailable.");
    const preference = await forOwner(ownerId, async (sql) => {
      await lockOwner(sql, ownerId);
      const [saved] = await sql.query(`
        INSERT INTO nexus.routing_preferences (owner_id, allow_remote, remote_key)
        VALUES ($1, $2, $3)
        ON CONFLICT (owner_id) DO UPDATE SET allow_remote = EXCLUDED.allow_remote,
          remote_key = EXCLUDED.remote_key, updated_at = now()
        RETURNING allow_remote, updated_at
      `, [ownerId, input.allowRemote, key]);
      return saved;
    });
    return privateJson({ preference });
  });
}
