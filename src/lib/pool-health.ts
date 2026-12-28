// SCRUM-47: owner-facing provider pool health, from the masked
// snapshot in GET /api/routing-preferences. Key values never reach
// the client; only masked ids, load and cooldowns are shown.
export type PoolKeyHealth = {
  maskedKeyId: string;
  inFlight: number;
  maxInFlight: number;
  rpmUsed: number;
  rpmLimit: number;
  rpdUsed: number;
  rpdLimit: number;
  cooldownUntil: string | null;
  health: "healthy" | "cooldown" | "degraded";
  lastError: string | null;
};
export type PoolHealth = {
  configured: boolean;
  queueLength: number;
  providers: { id: string; displayName: string; model: string; keys: PoolKeyHealth[] }[];
};

export function poolHealthSummary(pool: PoolHealth | undefined): string {
  if (!pool) return "Provider health is not available on this deployment yet.";
  if (!pool.configured) return "No external provider pool is configured; the on-premises model is used.";
  const keys = pool.providers.flatMap((provider) => provider.keys);
  const healthy = keys.filter((key) => key.health === "healthy").length;
  const cooldown = keys.filter((key) => key.health === "cooldown").length;
  const degraded = keys.filter((key) => key.health === "degraded").length;
  return `${healthy} healthy, ${cooldown} in cooldown, ${degraded} degraded · queue ${pool.queueLength}`;
}

export function keyLoadLabel(key: PoolKeyHealth): string {
  return `${key.maskedKeyId}: ${key.health}, load ${key.inFlight}/${key.maxInFlight} in flight, ${key.rpmUsed}/${key.rpmLimit} rpm, ${key.rpdUsed}/${key.rpdLimit} rpd${key.cooldownUntil ? `, cooldown until ${key.cooldownUntil}` : ""}`;
}
