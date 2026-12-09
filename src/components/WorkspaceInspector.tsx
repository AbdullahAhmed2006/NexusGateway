"use client";

import { useEffect, useState } from "react";
import { Files, X } from "lucide-react";
import { api, dateLabel, errorMessage } from "../lib/client";
import type { DocumentRecord, Turn } from "../lib/types";
import { Notice } from "./Notice";

export function WorkspaceInspector({ latest, busy, onClose }: { latest?: Turn; busy: boolean; onClose: () => void }) {
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    const cancel = new AbortController();
    const load = () => api<{ documents: DocumentRecord[] }>("/api/documents", { signal: cancel.signal })
      .then((result) => { setDocuments(result.documents); setError(""); })
      .catch((cause) => { if (!cancel.signal.aborted) setError(errorMessage(cause)); });
    void load();
    const timer = window.setInterval(load, 10_000);
    return () => { clearInterval(timer); cancel.abort(); };
  }, [latest?.request_id, busy]);

  return (
    <aside aria-label="Workspace inspector" className="max-h-[min(38dvh,22rem)] shrink-0 overflow-y-auto border-b border-white/[0.08] bg-surface px-4 py-3 sm:px-7">
      <div className="mx-auto max-w-5xl space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><Files size={15} className="text-indigo-200" /> Workspace inspector</h2>
          <button type="button" onClick={onClose} aria-label="Close workspace inspector" className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-800"><X size={16} /></button>
        </div>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="grid gap-4 sm:grid-cols-2">
          <section>
            <h3 className="text-xs font-semibold text-zinc-200">Current response</h3>
            <p className="mt-1 text-xs text-zinc-400">{busy ? "Processing" : latest ? "Saved" : "Waiting for a prompt"}</p>
            {latest?.results?.map((result) => result.kind !== "notice" && <p key={result.taskId} className="mt-1 break-words text-xs text-zinc-300">
              {result.kind === "evidence" ? `Verified excerpt · ${result.source.name}` : `Suggested source · ${result.language}`}
            </p>)}
          </section>
          <section>
            <h3 className="text-xs font-semibold text-zinc-200">Your documents</h3>
            {!documents.length && <p className="mt-1 text-xs text-zinc-400">No documents uploaded.</p>}
            <ul className="mt-1 space-y-1.5">
              {documents.map((item) => <li key={item.id} className="break-words text-xs text-zinc-300">{item.name} · {item.indexed ? "Indexed" : "Stored"} · {dateLabel(item.created_at)}</li>)}
            </ul>
          </section>
        </div>
      </div>
    </aside>
  );
}
