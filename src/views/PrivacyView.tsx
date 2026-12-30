"use client";

import { useEffect, useState } from "react";
import { FileCheck2, ScanSearch, ShieldCheck } from "lucide-react";
import { Notice } from "../components/Notice";
import { MemoryFacts } from "../components/MemoryFacts";
import { ProviderPreference } from "../components/ProviderPreference";
import { api, dateLabel, errorMessage, json } from "../lib/client";
import type { ConsentEvent, ConsentPurpose, View } from "../lib/types";
import { secondaryButton, solidButton } from "../lib/ui";

const purposes = [
  { id: "ingestion", title: "Document ingestion", icon: FileCheck2, reason: "Store text and Markdown files you choose to upload in your private library. Withdrawal stops new uploads." },
  { id: "vectorization", title: "Document indexing", icon: ScanSearch, reason: "Allow the local document index (BM25 + on-device-style lexical vectors, no external embedding service) to find documents in chat. Withdrawal clears index entries and keeps your original files." },
  { id: "training", title: "Project training", icon: ShieldCheck, reason: "Record whether you would allow project training. Training is disabled in this build." },
] as const;

type Policy = { version: string; current: Record<ConsentPurpose, ConsentEvent | null>; history: ConsentEvent[] };
const label = (id: ConsentPurpose) => purposes.find((purpose) => purpose.id === id)?.title ?? id;

export function PrivacyView({ onNavigate }: { onNavigate: (view: View) => void }) {
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [pending, setPending] = useState<ConsentPurpose | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => { void api<Policy>("/api/consents").then(setPolicy, (cause) => setError(errorMessage(cause))); }, []);

  async function setChoice(purpose: ConsentPurpose, accepted: boolean) {
    if (!policy) return;
    setPending(purpose);
    setError("");
    setMessage("");
    try {
      const { event } = await api<{ event: ConsentEvent }>("/api/consents", json("POST", { purpose, accepted, version: policy.version }));
      setPolicy({ ...policy, current: { ...policy.current, [purpose]: event }, history: [event, ...policy.history].slice(0, 20) });
      setMessage(`${label(purpose)} is now ${accepted ? "allowed" : "off"}.`);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-5 px-4 py-6 sm:px-7">
        <section className="space-y-2">
          <h2 className="text-2xl font-semibold tracking-tight">Processing choices</h2>
          <p className="text-sm text-zinc-400">{policy ? `Policy version ${policy.version}` : "Loading policy…"} · Each choice applies to your account.</p>
        </section>
        {error && <Notice tone="error">{error}</Notice>}
        {message && <Notice tone="success">{message}</Notice>}
        {purposes.map((purpose) => {
          const event = policy?.current[purpose.id];
          const accepted = event?.accepted === true;
          return (
            <section key={purpose.id} className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/[0.08] bg-surface p-4">
              <div className="min-w-0 max-w-xl">
                <h3 className="flex items-center gap-2 font-medium text-zinc-100"><purpose.icon size={17} className="text-indigo-300" /> {purpose.title}</h3>
                <p className="mt-2 text-sm text-zinc-400">{purpose.reason}</p>
                <p className="mt-2 text-xs text-zinc-300">{event ? `${accepted ? "Allowed" : "Off"} · ${dateLabel(event.created_at)}` : "Off by default"}</p>
              </div>
              <button className={accepted ? secondaryButton : solidButton} disabled={!policy || Boolean(pending)}
                onClick={() => void setChoice(purpose.id, !accepted)}>{pending === purpose.id ? "Saving…" : accepted ? `Withdraw ${purpose.title.toLowerCase()}` : `Allow ${purpose.title.toLowerCase()}`}</button>
            </section>
          );
        })}
        <MemoryFacts />
        <ProviderPreference />
        <section className="space-y-3 rounded-xl border border-white/[0.08] bg-surface p-4">
          <h3 className="font-medium">Content rights</h3>
          <p className="text-sm text-zinc-400">Upload material you own or have permission to use. You retain your existing rights in your files. You may reuse local demo examples subject to third-party rights in material you supply.</p>
          <p className="text-sm text-zinc-400">Your provider preference applies separately from document indexing and training consent.</p>
          <button className={secondaryButton} onClick={() => onNavigate("knowledge-base")}>Manage documents</button>
        </section>
        {Boolean(policy?.history.length) && <details className="rounded-xl border border-white/[0.08] bg-surface p-4">
          <summary className="cursor-pointer font-medium">Consent history</summary>
          <ul className="mt-3 divide-y divide-zinc-800 text-sm text-zinc-300">
            {policy?.history.map((event) => <li className="py-2" key={event.id}>{label(event.purpose)} · {event.accepted ? "Allowed" : "Withdrawn"} · {dateLabel(event.created_at)} · policy {event.policy_version}</li>)}
          </ul>
        </details>}
      </div>
    </div>
  );
}
