"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { SkeletonRows } from "../components/Skeleton";
import { Notice } from "../components/Notice";
import { api, errorMessage } from "../lib/client";
import {
  defaultRegistryFilters,
  filterRegistry,
  registryOptions,
  registryResultLabel,
  registrySummary,
  type RegistryFilters,
} from "../lib/model-registry-controls";
import type { Intent } from "../lib/types";
import { fieldClass, secondaryButton } from "../lib/ui";

type Model = {
  id: string; version: string; provider: string; model: string; intents: Intent[]; status: string;
  environment: string; inputCharacters: number; outputProtocol: string; billing: string; reviewedAt: string;
  dailyCallLimit?: number;
};

const selectClass = fieldClass + " mt-0";

export function ModelsView() {
  const [registry, setRegistry] = useState<{ version: string; models: Model[] } | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [filters, setFilters] = useState<RegistryFilters>(defaultRegistryFilters);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      setRegistry(await api<{ version: string; models: Model[] }>("/api/models"));
      setError("");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const models = useMemo(() => registry?.models ?? [], [registry]);
  const shown = useMemo(() => filterRegistry(models, filters), [models, filters]);
  const summary = useMemo(() => registrySummary(models, shown.length), [models, shown.length]);
  const set = (patch: Partial<RegistryFilters>) => setFilters((current) => ({ ...current, ...patch }));

  return (
    <main className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-5 px-5 py-7 sm:px-8">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-semibold">Routing profiles {registry && <span className="ml-1 font-mono text-sm text-zinc-400">v{registry.version}</span>}</h2>
            <p className="mt-1 text-sm text-zinc-400">The catalog lists which services support each intent and which model versions are available. It is read-only: there is no admin role or billing control in this build.</p>
          </div>
          <button className={secondaryButton} disabled={refreshing} onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        </div>
        {error && <Notice tone="error">{error}</Notice>}

        {registry === null && !error && <SkeletonRows label="Loading routing profiles" rows={2} />}

        {registry !== null && (
          <>
            <section aria-label="Registry summary" className="grid gap-3 rounded-xl border border-white/[0.08] bg-surface p-4 text-sm sm:grid-cols-3">
              <div>
                <p className="text-xs text-zinc-400">Profiles</p>
                <p className="mt-0.5 font-mono text-zinc-100">{summary.total}</p>
              </div>
              <div>
                <p className="text-xs text-zinc-400">By status</p>
                <p className="mt-0.5 capitalize text-zinc-100">{summary.byStatus.map(({ label, count }) => `${label} ${count}`).join(" · ") || "—"}</p>
              </div>
              <div>
                <p className="text-xs text-zinc-400">By environment</p>
                <p className="mt-0.5 capitalize text-zinc-100">{summary.byEnvironment.map(({ label, count }) => `${label} ${count}`).join(" · ") || "—"}</p>
              </div>
              <p className="text-xs text-zinc-400 sm:col-span-3">
                Intents covered: {summary.intentsCovered.join(", ") || "none recorded"} · Counts come from the live registry response, not sample data.
              </p>
            </section>

            <section aria-label="Registry controls" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <label className="text-xs text-zinc-400">Search
                <input className={selectClass} type="search" maxLength={100} placeholder="Provider, model, profile…" value={filters.query}
                  onChange={(event) => set({ query: event.target.value })} />
              </label>
              <label className="text-xs text-zinc-400">Intent
                <select className={selectClass} value={filters.intent} onChange={(event) => set({ intent: event.target.value })}>
                  <option value="all">All intents</option>
                  {registryOptions(models, "intents").map((intent) => <option key={intent} value={intent}>{intent}</option>)}
                </select>
              </label>
              <label className="text-xs text-zinc-400">Status
                <select className={selectClass} value={filters.status} onChange={(event) => set({ status: event.target.value })}>
                  <option value="all">All statuses</option>
                  {registryOptions(models, "status").map((status) => <option key={status} value={status}>{status}</option>)}
                </select>
              </label>
              <label className="text-xs text-zinc-400">Environment
                <select className={selectClass} value={filters.environment} onChange={(event) => set({ environment: event.target.value })}>
                  <option value="all">All environments</option>
                  {registryOptions(models, "environment").map((environment) => <option key={environment} value={environment}>{environment}</option>)}
                </select>
              </label>
              <label className="text-xs text-zinc-400">Sort by
                <select className={selectClass} value={filters.sort} onChange={(event) => set({ sort: event.target.value as RegistryFilters["sort"] })}>
                  <option value="id">Profile</option>
                  <option value="provider">Provider</option>
                  <option value="status">Status</option>
                </select>
              </label>
            </section>

            <p role="status" aria-live="polite" className="text-sm text-zinc-400">{registryResultLabel(summary)}</p>
            {!models.length && <p className="text-sm text-zinc-400">The registry returned no routing profiles.</p>}
            {Boolean(models.length) && !shown.length && (
              <p className="text-sm text-zinc-400">
                No routing profiles match these controls.{" "}
                <button className="font-medium text-indigo-300 underline" onClick={() => setFilters(defaultRegistryFilters)}>Clear controls</button>
              </p>
            )}
          </>
        )}

        {shown.map((model) => <section key={model.id + model.version} className="space-y-3 rounded-xl border border-white/[0.08] bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="break-all font-mono text-sm text-indigo-200">{model.id}@{model.version}</h3>
            <p className="text-xs capitalize text-zinc-400">{model.status}</p>
          </div>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            {[
              ["Provider", model.provider], ["Model", model.model], ["Environment", model.environment], ["Intents", model.intents.join(", ")],
              ["Input limit", model.inputCharacters.toLocaleString() + " characters"], ["Output", model.outputProtocol],
              ["Billing", model.billing], ["Reviewed", model.reviewedAt],
              ...(model.dailyCallLimit ? [["Account limit", `${model.dailyCallLimit} model calls per day`]] : []),
            ].map(([label, value]) => <div key={label}><dt className="text-xs text-zinc-400">{label}</dt><dd className="mt-0.5 capitalize">{value}</dd></div>)}
          </dl>
        </section>)}
      </div>
    </main>
  );
}
