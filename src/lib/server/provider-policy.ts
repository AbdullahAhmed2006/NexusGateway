import { forOwner } from "./db";
import type { Sql } from "./db";
import { remoteProviderKey } from "./providers";

export { modelCallsPerDay } from "./routing";

export async function readRoutingPreference(sql: Sql, ownerId: string) {
  const [preference] = await sql.query<{ allow_remote: boolean; updated_at: string; remote_key: string | null }>(
    "SELECT allow_remote, remote_key, updated_at FROM nexus.routing_preferences WHERE owner_id = $1", [ownerId],
  );
  const key = remoteProviderKey();
  return {
    allow_remote: Boolean(key && preference?.allow_remote && preference.remote_key === key),
    updated_at: preference?.updated_at ?? null,
  };
}

export async function permitsRemote(ownerId: string) {
  return forOwner(ownerId, async (sql) => (await readRoutingPreference(sql, ownerId)).allow_remote);
}
