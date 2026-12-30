"use client";

import { useEffect, useState } from "react";
import { Brain, Check, Pencil, X } from "lucide-react";
import { SkeletonRows } from "./Skeleton";
import { Notice } from "./Notice";
import { api, errorMessage, json } from "../lib/client";
import { fieldClass, secondaryButton, solidButton } from "../lib/ui";

type Fact = {
  factId: string;
  kind: string;
  value: string;
  sourceExcerpt: string;
  status: "extracted" | "approved" | "corrected" | "rejected";
  supersedesFactId: string | null;
};
type FactList = { available: boolean; facts: Fact[] };
type Action = "approve" | "reject" | "correct";

/** SM-07 (SCRUM-80): review exact facts kept in two-tier memory. */
export function MemoryFacts() {
  const [data, setData] = useState<FactList | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState("");
  const [editing, setEditing] = useState("");
  const [draft, setDraft] = useState("");

  useEffect(() => {
    void api<FactList>("/api/memory/facts").then(setData, (cause) => setError(errorMessage(cause)));
  }, []);

  async function review(fact: Fact, action: Action) {
    setPending(fact.factId);
    setError("");
    setMessage("");
    try {
      const { fact: updated } = await api<{ fact: Fact }>(
        "/api/memory/facts",
        json("POST", { factId: fact.factId, action, value: action === "correct" ? draft : undefined }),
      );
      setData((current) => current && {
        ...current,
        facts: action === "correct"
          ? [updated, ...current.facts.map((item) =>
              item.factId === fact.factId ? { ...item, status: "corrected" as const } : item)]
          : current.facts.map((item) => (item.factId === updated.factId ? updated : item)),
      });
      setEditing("");
      setMessage(action === "correct"
        ? "Fact corrected. The original is kept for provenance and no longer used."
        : action === "approve" ? "Fact approved." : "Fact rejected and removed from memory context.");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending("");
    }
  }

  const live = data?.facts.filter((fact) => fact.status === "extracted" || fact.status === "approved") ?? [];
  const settled = data?.facts.filter((fact) => fact.status === "corrected" || fact.status === "rejected") ?? [];

  return (
    <section className="space-y-3 rounded-xl border border-white/[0.08] bg-surface p-4">
      <h3 className="flex items-center gap-2 font-medium text-zinc-100">
        <Brain size={17} className="text-indigo-300" /> Memory facts
      </h3>
      <p className="text-sm text-zinc-400">
        Exact facts kept verbatim from your threads. Approve the ones that are right,
        reject wrong ones, or correct a value — the original stays on record but is no longer used.
      </p>
      {error && <Notice tone="error">{error}</Notice>}
      {message && <Notice tone="success">{message}</Notice>}
      {!data && !error && <SkeletonRows label="Loading memory facts" rows={2} />}
      {data && !data.available && (
        <p className="text-sm text-zinc-400">Memory review is not available on this deployment yet.</p>
      )}
      {data?.available && live.length === 0 && (
        <p className="text-sm text-zinc-400">No memory facts yet. Facts appear here after chats record exact details.</p>
      )}
      <ul className="space-y-3">
        {live.map((fact) => (
          <li key={fact.factId} className="rounded-lg border border-white/[0.06] p-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-xs text-zinc-300">{fact.kind}</span>
              <span className="font-medium text-zinc-100">{fact.value}</span>
              <span className="text-xs text-zinc-500">{fact.status}</span>
              {fact.supersedesFactId && <span className="text-xs text-zinc-500">corrected value</span>}
            </div>
            {fact.sourceExcerpt && (
              <p className="mt-1 text-xs text-zinc-500">Source: {fact.sourceExcerpt}</p>
            )}
            {editing === fact.factId ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input
                  className={`${fieldClass} mt-0 max-w-sm flex-1`}
                  value={draft}
                  maxLength={300}
                  aria-label="Corrected value"
                  onChange={(event) => setDraft(event.target.value)}
                />
                <button className={solidButton} disabled={pending === fact.factId || !draft.trim()}
                  onClick={() => void review(fact, "correct")}>Save correction</button>
                <button className={secondaryButton} onClick={() => setEditing("")}>Cancel</button>
              </div>
            ) : (
              <div className="mt-2 flex flex-wrap gap-2">
                {fact.status !== "approved" && (
                  <button className={secondaryButton} disabled={pending === fact.factId}
                    onClick={() => void review(fact, "approve")}><Check size={14} /> Approve</button>
                )}
                <button className={secondaryButton} disabled={pending === fact.factId}
                  onClick={() => { setEditing(fact.factId); setDraft(fact.value); }}>
                  <Pencil size={14} /> Correct
                </button>
                <button className={secondaryButton} disabled={pending === fact.factId}
                  onClick={() => void review(fact, "reject")}><X size={14} /> Reject</button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {settled.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm text-zinc-300">
            Corrected and rejected facts ({settled.length})
          </summary>
          <ul className="mt-2 space-y-1 text-sm text-zinc-500">
            {settled.map((fact) => (
              <li key={fact.factId}>{fact.kind}: {fact.value} · {fact.status}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
