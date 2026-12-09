"use client";

import { useEffect, useState } from "react";
import { api, dateLabel, errorMessage, json } from "../lib/client";
import { secondaryButton, solidButton } from "../lib/ui";
import { Notice } from "./Notice";

type Preference = { allow_remote: boolean; updated_at: string | null };
type RoutingSettings = {
  preference: Preference;
  providers: { id: string; environment: string; provider: string; active: boolean }[];
  callsReserved: number;
  dailyLimit: number;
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
  const remoteAvailable = settings?.providers.some((provider) => provider.environment === "external" && provider.active) ?? false;
  return (
    <section className="space-y-3 rounded-xl border border-white/[0.08] bg-surface p-4">
      <h3 className="font-medium">Model provider preferences</h3>
      <p className="text-sm text-zinc-400">Nexus prefers the on-premises model. You can also allow the configured external Ollama service to receive the text of a coding task. Document contents and account data stay in Nexus.</p>
      {error && <Notice tone="error">{error}</Notice>}
      {settings && <div className="space-y-2 text-sm text-zinc-300">
        <p>{allowed ? "External coding provider allowed" : "On-premises only"}{settings.preference.updated_at ? ` · ${dateLabel(settings.preference.updated_at)}` : ""}</p>
        <p>{settings.callsReserved} of {settings.dailyLimit} daily model calls reserved, including possible format repairs.</p>
      </div>}
      {remoteAvailable || allowed ? (
        <button className={allowed ? secondaryButton : solidButton} disabled={saving} onClick={() => void save(!allowed)}>
          {saving ? "Saving…" : allowed ? "Use on-premises only" : "Allow external Ollama"}
        </button>
      ) : settings && <p className="text-xs text-zinc-400">An external Ollama service is unavailable.</p>}
    </section>
  );
}
