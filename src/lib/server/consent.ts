import type { ConsentEvent, ConsentPurpose } from "../types";
import type { Sql } from "./db";

export const policyVersion = "2026-12-09";

export const consentPurposes: readonly ConsentPurpose[] = ["ingestion", "vectorization", "training"];

export async function lockOwner(sql: Sql, ownerId: string) {
  await sql.query("SELECT owner_id FROM nexus.profiles WHERE owner_id = $1 FOR UPDATE", [ownerId]);
}

export async function currentConsents(sql: Sql, ownerId: string) {
  const rows = await sql.query<ConsentEvent>(`
    SELECT DISTINCT ON (purpose) id::text, purpose, accepted, policy_version, created_at
    FROM nexus.consent_events e WHERE owner_id = $1 AND policy_version = $2
    ORDER BY e.purpose, e.id DESC
  `, [ownerId, policyVersion]);
  return Object.fromEntries(consentPurposes.map((purpose) => [
    purpose, rows.find((row) => row.purpose === purpose) ?? null,
  ])) as Record<ConsentPurpose, ConsentEvent | null>;
}
