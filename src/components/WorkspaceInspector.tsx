"use client";

import { useEffect, useState } from "react";
import { Files, X } from "lucide-react";
import { api, dateLabel, errorMessage } from "../lib/client";
import { documentStateLabel, evidenceProvenanceLabel, liveStateLabel, traceStepLabel } from "../lib/inspector-state";
import type { DocumentRecord, Turn } from "../lib/types";
import { Notice } from "./Notice";

export function WorkspaceInspector({ turns, latest, busy, onClose }: { turns: Turn[]; latest?: Turn; busy: boolean; onClose: () => void }) {
  const [documents, setDocuments] = useState<DocumentRecord[] | null>(null);
  const [error, setError] = useState("");
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null);
  useEffect(() => {
    const cancel = new AbortController();
    const load = () => api<{ documents: DocumentRecord[] }>("/api/documents", { signal: cancel.signal })
      .then((result) => { setDocuments(result.documents); setError(""); setRefreshedAt(new Date().toISOString()); })
      .catch((cause) => { if (!cancel.signal.aborted) setError(errorMessage(cause)); });
    void load();
    const timer = window.setInterval(load, 10_000);
    return () => { clearInterval(timer); cancel.abort(); };
  }, [latest?.request_id, busy]);

  const evidence = turns.flatMap((turn) => (turn.results ?? []).flatMap((result) => result.kind === "evidence" ? [{
    id: `${turn.request_id}-${result.taskId}`, savedAt: turn.created_at, source: result.source,
  }] : [])).slice(-4).reverse();
  const steps = latest?.trace.steps ?? [];

  return (
    <aside aria-label="Workspace inspector" className="max-h-[min(38dvh,22rem)] shrink-0 overflow-y-auto border-b border-white/[0.08] bg-white/[0.04] backdrop-blur-xl px-4 py-3 sm:px-7">
      <div className="mx-auto max-w-5xl space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><Files size={15} className="text-indigo-200" /> Workspace inspector</h2>
          <button type="button" onClick={onClose} aria-label="Close workspace inspector" className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-800"><X size={16} /></button>
        </div>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="grid gap-4 sm:grid-cols-2">
          <section aria-live="polite">
            <h3 className="text-xs font-semibold text-zinc-200">Live state</h3>
            <p className="mt-1 text-xs text-zinc-400">{liveStateLabel(busy, latest)}{latest ? ` · profile v${latest.trace.version}` : ""}</p>
            {!steps.length && <p className="mt-1 text-xs text-zinc-400">No routing steps yet.</p>}
            <ul className="mt-1 space-y-1">
              {steps.map((step) => <li key={step.id} className="break-words text-xs text-zinc-300">{traceStepLabel(step)}</li>)}
            </ul>
            {latest?.results?.map((result) => result.kind === "code" && <p key={result.taskId} className="mt-1 break-words text-xs text-zinc-300">
              Suggested code · {result.language}
            </p>)}
            <h3 className="mt-3 text-xs font-semibold text-zinc-200">Saved document evidence</h3>
            {!evidence.length && <p className="mt-1 text-xs text-zinc-400">No document quotes in this conversation.</p>}
            {evidence.map(({ id, savedAt, source }) => <details key={id} className="mt-2 rounded-md border border-zinc-700 p-2 text-xs">
              <summary className="cursor-pointer break-words text-zinc-200">{source.name} · Document quote</summary>
              <blockquote className="mt-2 whitespace-pre-wrap break-words border-l-2 border-indigo-300/50 pl-2 text-zinc-300">{source.excerpt}</blockquote>
              <p className="mt-2 break-all text-zinc-400">{evidenceProvenanceLabel(source)} · Reference {source.id} · Saved {dateLabel(savedAt)}</p>
            </details>)}
          </section>
          <section>
            <h3 className="text-xs font-semibold text-zinc-200">Your documents</h3>
            <p className="mt-1 text-xs text-zinc-400">{refreshedAt ? `Updated ${dateLabel(refreshedAt)}` : "Loading documents…"}</p>
            {documents !== null && !documents.length && <p className="mt-1 text-xs text-zinc-400">No documents uploaded.</p>}
            <ul className="mt-1 space-y-1.5">
              {(documents ?? []).map((item) => <li key={item.id} className="break-words text-xs text-zinc-300">{item.name} · {documentStateLabel(item)} · {dateLabel(item.created_at)}</li>)}
            </ul>
          </section>
        </div>
      </div>
    </aside>
  );
}
