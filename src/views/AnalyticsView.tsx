"use client";

import { useEffect, useState } from "react";
import { Check, Key, Shield } from "lucide-react";
import { api, errorMessage } from "../lib/client";
import { SkeletonRows } from "../components/Skeleton";
import { Notice } from "../components/Notice";
import type { Plan, Range } from "../lib/types";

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
  byModel: {
    providerProfile: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    measuredDispatches: number;
    unknownDispatches: number;
  }[];
};

type UsageSettings = {
  callsReserved: number;
  dailyLimit: number;
  tokenUsage?: TokenUsage;
};

type AnalyticsViewProps = {
  plan: Plan;
  onPlanChange: (plan: Plan) => void;
  range: Range;
  onRangeChange: (range: Range) => void;
  used: number;
  runs: number;
};

/**
 * SM-04 Slice 3: usage figures come from measured provider token
 * counts via /api/routing-preferences. No mock model names, dollar
 * costs, or plan quotas are shown; when the hosted migration has
 * not been applied the panel says tracking is unavailable instead
 * of showing fake zeros.
 */
export function AnalyticsView(_props: AnalyticsViewProps) {
  const [tab, setTab] = useState<"billing" | "security">("billing");
  const [copiedKey, setCopiedKey] = useState(false);
  const [settings, setSettings] = useState<UsageSettings | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void api<UsageSettings>("/api/routing-preferences").then(setSettings, (cause) => setError(errorMessage(cause)));
  }, []);

  const copyKey = () => {
    try {
      navigator.clipboard.writeText("nx_live_9a87f2e1c4b0451a89d71c8932ef");
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 2000);
    } catch {}
  };

  const usage = settings?.tokenUsage;
  const pct = usage?.ratio == null ? null : Math.min(100, Math.round(usage.ratio * 100));

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[1080px] px-6 py-8 lg:px-8">
        <div className="mb-6">
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-400">Account &amp; Infrastructure</p>
          <h2 className="mt-1 text-2xl font-bold tracking-[-0.02em] text-zinc-100">Settings &amp; Usage</h2>
          <p className="mt-1 text-sm text-zinc-400">
            Measured model-call and token usage for the last 24 hours, reported by the provider.
          </p>
        </div>

        <div className="mb-6 flex border-b border-zinc-800">
          <button
            onClick={() => setTab("billing")}
            className={`pb-3 text-sm font-medium transition duration-150 border-b-2 mr-6 ${
              tab === "billing" ? "border-indigo-500 text-zinc-100" : "border-transparent text-zinc-400 hover:text-zinc-300"
            }`}
          >
            Usage
          </button>
          <button
            onClick={() => setTab("security")}
            className={`pb-3 text-sm font-medium transition duration-150 border-b-2 ${
              tab === "security" ? "border-indigo-500 text-zinc-100" : "border-transparent text-zinc-400 hover:text-zinc-300"
            }`}
          >
            Security &amp; Access
          </button>
        </div>

        {tab === "billing" ? (
          <div className="space-y-6">
            {error && <Notice tone="error">{error}</Notice>}
            <div className="rounded-2xl border border-zinc-800/60 bg-surface p-6 shadow-md">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">Measured usage — last 24 hours</span>
              {!settings && !error && <div className="mt-4"><SkeletonRows label="Loading usage" rows={1} /></div>}
              {settings && (
                <div className="mt-4 space-y-3 text-sm text-zinc-300">
                  <p>{settings.callsReserved} of {settings.dailyLimit} model calls used or reserved.</p>
                  {!usage || !usage.available || usage.totalTokens === null ? (
                    <p className="text-zinc-400">Token usage tracking is not available on this deployment yet.</p>
                  ) : (
                    <>
                      <p>
                        <span className="text-2xl font-bold text-zinc-100">{usage.totalTokens.toLocaleString()}</span>{" "}
                        measured tokens ({(usage.inputTokens ?? 0).toLocaleString()} input · {(usage.outputTokens ?? 0).toLocaleString()} output)
                        {" "}of {usage.budgetTokens.toLocaleString()} daily token budget{pct === null ? "" : ` (${pct}%)`}.
                      </p>
                      {pct !== null && (
                        <div className="h-2 overflow-hidden rounded-full bg-zinc-800/60" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Daily token budget used">
                          <div className={`h-full rounded-full ${usage.warning ? "bg-amber-500" : "bg-indigo-500"}`} style={{ width: `${pct}%` }} />
                        </div>
                      )}
                      {usage.warning && <p className="text-amber-400">Warning: token usage is at or above 80% of the daily budget.</p>}
                      {(usage.unknownDispatches ?? 0) > 0 && (
                        <p className="text-xs text-zinc-400">
                          {usage.unknownDispatches} dispatch(es) had no token count reported by the provider; totals cover measured dispatches only.
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            {usage?.available && usage.byModel.length > 0 && (
              <div className="rounded-2xl border border-zinc-800/60 bg-surface p-6 shadow-md">
                <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">Measured tokens by model</span>
                <div className="mt-4 space-y-3">
                  {usage.byModel.map((entry) => (
                    <div key={`${entry.providerProfile}-${entry.model}`} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="text-zinc-200">{entry.model} <span className="text-xs text-zinc-400">({entry.providerProfile})</span></span>
                      <span className="font-mono text-xs text-zinc-400">
                        {entry.totalTokens.toLocaleString()} tokens · {entry.measuredDispatches} measured dispatch(es)
                        {entry.unknownDispatches > 0 ? ` · ${entry.unknownDispatches} unknown` : ""}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            <div className="rounded-2xl border border-zinc-800/60 bg-surface p-6 shadow-md">
              <div className="flex items-center gap-2 mb-4">
                <Key size={18} className="text-indigo-400" />
                <h3 className="text-base font-semibold text-zinc-100">Gateway API Credentials</h3>
              </div>
              <p className="text-xs text-zinc-400 mb-4">
                Use this bearer token to authenticate external microservices, SDK clients, or CLI instances directly to Nexus Gateway.
              </p>
              <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950 p-3">
                <code className="flex-1 font-mono text-xs text-indigo-300 truncate">
                  nx_live_9a87f2e1c4b0451a89d71c8932ef
                </code>
                <button
                  onClick={copyKey}
                  className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
                >
                  {copiedKey ? <Check size={12} className="text-emerald-400" /> : null}
                  {copiedKey ? "Copied" : "Copy Key"}
                </button>
              </div>
            </div>

            <div className="rounded-2xl border border-zinc-800/60 bg-surface p-6 shadow-md">
              <div className="flex items-center gap-2 mb-2">
                <Shield size={18} className="text-emerald-400" />
                <h3 className="text-base font-semibold text-zinc-100">Zero-Data Retention Guarantee</h3>
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                All prompt embeddings, chat traces, and tool execution environments are held ephemerally in active memory. No user payload data is stored permanently or used to train public foundation models.
              </p>
              <div className="mt-4 flex items-center gap-2 text-xs text-emerald-400 font-medium">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                <span>Enterprise SOC2 Type II &amp; HIPAA Compliant</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
