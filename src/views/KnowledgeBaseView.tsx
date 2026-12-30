"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { FileText, UploadCloud } from "lucide-react";
import { HoldButton } from "../components/HoldButton";
import { Notice } from "../components/Notice";
import { api, dateLabel, errorMessage, json } from "../lib/client";
import type { DocumentRecord, View } from "../lib/types";
import { fieldClass, secondaryButton, solidButton } from "../lib/ui";

export function KnowledgeBaseView({ onNavigate }: { onNavigate: (view: View) => void }) {
  const [documents, setDocuments] = useState<DocumentRecord[] | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [rights, setRights] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  async function load() {
    setDocuments((await api<{ documents: DocumentRecord[] }>("/api/documents")).documents);
  }
  useEffect(() => { void load().catch((cause) => setError(errorMessage(cause))); }, []);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || !rights) return;
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const body = new FormData();
      body.set("document", file);
      body.set("rights", "yes");
      await api("/api/documents", { method: "POST", body });
      setFile(null);
      setRights(false);
      form.reset();
      await load();
      setMessage("Document uploaded.");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function changeDocument(id: string, action: "index" | "delete") {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await api<{ state?: string }>("/api/documents", json("PATCH", { id, action }));
      setConfirmDelete(null);
      await load();
      setMessage(action === "delete"
        ? result.state === "deleted" ? "Document removed and cleanup verified." : "Document removal is in progress."
        : "Document indexed.");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-5 px-4 py-6 sm:px-7">
        {error && <Notice tone="error">{error}</Notice>}
        {message && <Notice tone="success">{message}</Notice>}
        <section className="space-y-4 rounded-2xl border border-white/[0.08] bg-surface p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold"><UploadCloud className="text-indigo-300" size={20} /> Upload a document</h2>
          <p className="text-sm text-zinc-400">Upload UTF-8 text, Markdown, source code, or text-based PDF up to 5 MB. Scanned or encrypted PDFs are rejected. Manage ingestion and indexing permissions in Privacy.</p>
          <form onSubmit={upload} className="space-y-4">
            <label className="block text-sm">Document file
              <input className={fieldClass} type="file" accept=".txt,.md,.pdf,.ts,.tsx,.js,.jsx,.mjs,.json,.py,.java,.c,.cpp,.h,.cs,.go,.rs,.html,.css,.sql,.yml,.yaml" required onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
            </label>
            <label className="flex items-start gap-2 text-sm text-zinc-300">
              <input type="checkbox" className="mt-0.5 size-4 accent-indigo-400" checked={rights} onChange={(event) => setRights(event.target.checked)} required />
              I own this document or have permission to upload it.
            </label>
            <div className="flex flex-wrap gap-2">
              <button className={solidButton} disabled={busy || !file || !rights} type="submit">{busy ? "Working…" : "Upload document"}</button>
              <button className={secondaryButton} type="button" onClick={() => onNavigate("privacy")}>Privacy settings</button>
            </div>
          </form>
        </section>
        <section className="space-y-3">
          <h2 className="font-semibold">Your documents</h2>
          {documents?.length === 0 && <p className="rounded-xl border border-dashed border-zinc-700 p-4 text-sm text-zinc-400">Uploaded documents will appear here.</p>}
          <ul className="space-y-2">
            {documents?.map((document) => (
              <li key={document.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-surface p-4">
                <div className="min-w-0">
                  <p className="flex min-w-0 items-center gap-2 text-sm"><FileText size={17} className="shrink-0 text-indigo-300" /><span className="break-all">{document.name}</span></p>
                  <p className="mt-1 text-xs text-zinc-400">
                    {document.state === "deleted" ? "Removed · cleanup verified"
                      : document.state === "deleting" ? "Removing · excluded from search"
                      : document.indexed ? `Indexed${document.chunk_count ? ` · ${document.chunk_count} chunks` : ""}` : "Stored only"} · {dateLabel(document.created_at)}
                  </p>
                  {document.state === "deleted" && document.cleanup_report && <p className="mt-1 text-xs text-zinc-500">
                    Content and index removed · {document.cleanup_report.attempts} cleanup {document.cleanup_report.attempts === 1 ? "attempt" : "attempts"}
                  </p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {document.state === "active" && !document.indexed && <button className={secondaryButton} disabled={busy} onClick={() => void changeDocument(document.id, "index")}>Index</button>}
                  {document.state === "deleting" && <button className={secondaryButton} disabled={busy} onClick={() => void changeDocument(document.id, "delete")}>Retry cleanup</button>}
                  {document.state === "active" && (confirmDelete === document.id ? <>
                    <HoldButton label="Hold to remove" disabled={busy} onConfirm={() => void changeDocument(document.id, "delete")} />
                    <button className={secondaryButton} onClick={() => setConfirmDelete(null)}>Cancel</button>
                  </> : <button className={secondaryButton} disabled={busy} onClick={() => setConfirmDelete(document.id)}>Remove</button>)}
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
