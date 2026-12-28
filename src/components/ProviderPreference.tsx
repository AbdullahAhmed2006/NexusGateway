"use client";

import { useEffect, useState } from "react";
import { api, dateLabel, errorMessage, json } from "../lib/client";
import { secondaryButton, solidButton } from "../lib/ui";
import { Notice } from "./Notice";
import { keyLoadLabel, poolHealthSummary, type PoolHealth } from "../lib/pool-health";

type Preference = { allow_remote: boolean; updated_at: string | null };
type TokenUsage = {
  available: boolean;
  windowHours: 24;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  measuredDispatches: number | null;
  unknownDispatches: number | null;
  budgetTokens: number;
  ratio: number | null;
  warning: boolean;
  byModel: { providerProfile: string; model: string; inputTokens: number; outputTokens: number; totalTokens: number; measuredDispatches: number; unknownDispatches: number }[];
};
type RoutingSettings = {
  preference: Preference;
  providers: { id: string; environment: string; provider: string; active: boolean }[];
  callsReserved: number;
  dailyLimit: number;
  tokenUsage?: TokenUsage;
  pool?: PoolHealth;
};

export function ProviderPreference() {
  const [settings, setSettings] = useState<RoutingSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    void api<RoutingSettings>("/api/routing-preferences").then(setSettings, (cause) => setError(errorMessage(cause)));
  }, []);

  async function save(allowRemote: boolean) {
    setSaving(true);
    setError("");
    try {
      const { preference } = await api<{ preference: Preference }>("/api/routing-preferences", json("PATCH", { allowRemote }));
      setSettings((current) => current ? { ...current, preference } : current);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  const allowed = settings?.preference.allow_remote ?? false;
  const externalProviders = settings?.providers.filter((provider) => provider.environment === "external" && provider.active) ?? [];
  const remoteAvailable = externalProviders.length > 0;
  const externalNames = [...new Set(externalProviders.map((provider) => provider.provider))].join(", ");
  return (
    <section className="space-y-3 rounded-xl border border-white/[0.08] bg-surface p-4">
      <h3 className="font-medium">Model provider preferences</h3>
      <p className="text-sm text-zinc-400">Nexus prefers the on-premises model. You can also allow the configured external model services{externalNames ? ` (${externalNames})` : ""} to receive the text of a coding task. Document contents and account data stay in Nexus. If the configured external services change, you will be asked to allow them again.</p>
      {error && <Notice tone="error">{error}</Notice>}
      {settings && <div className="space-y-2 text-sm text-zinc-300">
        <p>{allowed ? "External coding provider allowed" : "On-premises only"}{settings.preference.updated_at ? ` · ${dateLabel(settings.preference.updated_at)}` : ""}</p>
        <p>{settings.callsReserved} of {settings.dailyLimit} model calls used or reserved in the last 24 hours.</p>
        <TokenUsagePanel usage={settings.tokenUsage} />
        <PoolHealthPanel pool={settings.pool} />
      </div>}
      {remoteAvailable || allowed ? (
        <button className={allowed ? secondaryButton : solidButton} disabled={saving} onClick={() => void save(!allowed)}>
          {saving ? "Saving…" : allowed ? "Use on-premises only" : "Allow external providers"}
        </button>
      ) : settings && <p className="text-xs text-zinc-400">No external model service is configured.</p>}
    </section>
  );
}

function TokenUsagePanel({ usage }: { usage?: TokenUsage }) {
  if (!usage || !usage.available || usage.totalTokens === null) {
    return <p className="text-xs text-zinc-400">Token usage tracking is not available on this deployment yet.</p>;
  }
  const pct = usage.ratio === null ? null : Math.min(100, Math.round(usage.ratio * 100));
  return (
    <div className="space-y-1.5">
      <p>
        {usage.totalTokens.toLocaleString()} measured tokens in the last 24 hours
        {" "}({(usage.inputTokens ?? 0).toLocaleString()} input · {(usage.outputTokens ?? 0).toLocaleString()} output)
        {" "}of {usage.budgetTokens.toLocaleString()} daily token budget{pct === null ? "" : ` (${pct}%)`}.
      </p>
      {pct !== null && (
        <div className="h-1.5 overflow-hidden rounded-full bg-zinc-800/60" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Daily token budget used">
          <div className={`h-full rounded-full ${usage.warning ? "bg-amber-500" : "bg-indigo-500"}`} style={{ width: `${pct}%` }} />
        </div>
      )}
      {usage.warning && <p className="text-amber-400">Warning: token usage is at or above 80% of the daily budget.</p>}
      {(usage.unknownDispatches ?? 0) > 0 && (
        <p className="text-xs text-zinc-400">{usage.unknownDispatches} dispatch(es) had no token count reported by the provider; the total covers measured dispatches only.</p>
      )}
      {usage.byModel.map((entry) => (
        <p key={`${entry.providerProfile}-${entry.model}`} className="text-xs text-zinc-400">
          {entry.model} ({entry.providerProfile}): {entry.totalTokens.toLocaleString()} measured tokens
        </p>
      ))}
    </div>
  );
}

function PoolHealthPanel({ pool }: { pool?: PoolHealth }) {
  return (
    <div className="space-y-1.5" aria-label="Provider health">
      <p>Provider health: {poolHealthSummary(pool)}</p>
      {pool?.configured && pool.providers.map((provider) => (
        <div key={provider.id} className="space-y-0.5">
          <p className="text-xs text-zinc-400">{provider.displayName} ({provider.model})</p>
          {provider.keys.map((key) => (
            <p key={key.maskedKeyId} className="text-xs text-zinc-400">{keyLoadLabel(key)}</p>
          ))}
          {!provider.keys.length && <p className="text-xs text-zinc-400">No keys configured for this provider.</p>}
        </div>
      ))}
    </div>
  );
}
