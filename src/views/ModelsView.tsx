"use client";

import { useEffect, useState } from "react";
import { Notice } from "../components/Notice";
import { api, errorMessage } from "../lib/client";
import type { Intent } from "../lib/types";

type Model = {
  id: string; version: string; provider: string; model: string; intents: Intent[]; status: string;
  environment: string; inputCharacters: number; outputProtocol: string; billing: string; reviewedAt: string;
  dailyCallLimit?: number;
};

export function ModelsView() {
  const [registry, setRegistry] = useState<{ version: string; models: Model[] } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { void api<{ version: string; models: Model[] }>("/api/models").then(setRegistry, (cause) => setError(errorMessage(cause))); }, []);

  return (
    <main className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-5 px-5 py-7 sm:px-8">
        <h2 className="text-xl font-semibold">Routing profiles {registry && <span className="ml-1 font-mono text-sm text-zinc-400">v{registry.version}</span>}</h2>
        <p className="text-sm text-zinc-400">The catalog lists which services support each intent and which model versions are available.</p>
        {error && <Notice tone="error">{error}</Notice>}
        {registry?.models.map((model) => <section key={model.id + model.version} className="space-y-3 rounded-xl border border-white/[0.08] bg-surface p-4">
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
