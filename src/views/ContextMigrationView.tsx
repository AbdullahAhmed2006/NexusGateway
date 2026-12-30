"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowRight, Camera, Download, History, MessageSquare, Scale, Trash2 } from "lucide-react";
import { Notice } from "../components/Notice";
import { api, dateLabel, downloadText, errorMessage, json } from "../lib/client";
import type { Thread, View } from "../lib/types";
import { fieldClass, secondaryButton, solidButton } from "../lib/ui";

type Checkpoint = {
  checkpointId: string;
  threadId: string;
  label: string;
  factCount: number;
  hasState: boolean;
  createdAt: string;
};
type ConflictFact = { factId: string; kind: string; value: string; status: string };
type Conflict = { key: string; kind: string; existing: ConflictFact; incoming: ConflictFact };
type MigrationResult = {
  threadId: string;
  title: string;
  targetModel: string | null;
  importedFacts: number;
  restoredState: boolean;
  conflicts: Conflict[];
};

/**
 * SM-05 / SM-08 / SM-09: real context migration, memory checkpoints and
 * fact-conflict resolution over the owner-scoped memory APIs. Migration
 * carries the thread SSO plus approved facts into a new thread labelled
 * for the target model; checkpoints snapshot and restore thread memory;
 * conflicts are resolved explicitly, never silently overwritten.
 */
export function ContextMigrationView({ onNavigate }: { onNavigate: (view: View) => void }) {
  const [threads, setThreads] = useState<Thread[]>([]);
  const [threadId, setThreadId] = useState("");
  const [targetModel, setTargetModel] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [checkpointsAvailable, setCheckpointsAvailable] = useState(true);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [label, setLabel] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const refresh = useCallback(async (selected: string) => {
    const [checkpointData, conflictData] = await Promise.all([
      api<{ available: boolean; checkpoints: Checkpoint[] }>(
        selected ? `/api/memory/checkpoints?threadId=${selected}` : "/api/memory/checkpoints",
      ),
      api<{ available: boolean; conflicts: Conflict[] }>("/api/memory/conflicts"),
    ]);
    setCheckpointsAvailable(checkpointData.available);
    setCheckpoints(checkpointData.checkpoints);
    setConflicts(conflictData.conflicts);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const [{ threads: loaded }, registry] = await Promise.all([
          api<{ threads: Thread[] }>("/api/threads"),
          api<{ models: Array<{ provider: string; model: string }> }>("/api/models")
            .catch(() => ({ models: [] })),
        ]);
        setThreads(loaded);
        setModels([...new Set(registry.models.map((entry) => entry.model))]);
        const first = loaded[0]?.id ?? "";
        setThreadId(first);
        await refresh(first);
      } catch (cause) {
        setError(errorMessage(cause));
      }
    })();
  }, [refresh]);

  async function act(name: string, work: () => Promise<string>) {
    setPending(name);
    setError("");
    setMessage("");
    try {
      setMessage(await work());
      await refresh(threadId);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending("");
    }
  }

  const selectedThread = threads.find((thread) => thread.id === threadId);

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[800px] space-y-5 px-6 py-8 lg:px-8">
        <div>
          <h2 className="text-2xl font-bold tracking-[-0.01em] text-zinc-100">
            Context migration, checkpoints &amp; conflicts
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-zinc-400">
            Move a conversation&apos;s distilled state (SSO) and approved exact facts into a new
            thread for another model, snapshot memory before risky changes, and resolve facts
            that contradict each other. Nothing is overwritten silently.
          </p>
        </div>

        {error && <Notice tone="error">{error}</Notice>}
        {message && <Notice tone="success">{message}</Notice>}

        <section className="space-y-3 rounded-2xl border border-zinc-800/60 bg-surface p-5">
          <h3 className="flex items-center gap-2 font-medium text-zinc-100">
            <ArrowRight size={17} className="text-indigo-300" /> Migrate context (SM-05)
          </h3>
          <label className="block text-sm text-zinc-300">
            Conversation
            <select
              className={fieldClass}
              value={threadId}
              onChange={(event) => {
                setThreadId(event.target.value);
                void refresh(event.target.value).catch((cause) => setError(errorMessage(cause)));
              }}
            >
              {threads.length === 0 && <option value="">No conversations yet</option>}
              {threads.map((thread) => (
                <option key={thread.id} value={thread.id}>{thread.title}</option>
              ))}
            </select>
          </label>
          <label className="block text-sm text-zinc-300">
            Target model
            <input
              className={fieldClass}
              value={targetModel}
              maxLength={100}
              list="migration-models"
              placeholder="e.g. gemma4:e4b"
              onChange={(event) => setTargetModel(event.target.value)}
            />
            <datalist id="migration-models">
              {models.map((model) => <option key={model} value={model} />)}
            </datalist>
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              className={solidButton}
              disabled={!threadId || pending !== ""}
              onClick={() => void act("migrate", async () => {
                const { migration } = await api<{ migration: MigrationResult }>(
                  "/api/memory/migration",
                  json("POST", { action: "migrate", threadId, targetModel: targetModel || undefined }),
                );
                return `Migrated to “${migration.title}”${migration.targetModel ? ` for ${migration.targetModel}` : ""}: `
                  + `${migration.importedFacts} approved fact(s)${migration.restoredState ? " and the thread state" : ""} carried over`
                  + (migration.conflicts.length ? `; ${migration.conflicts.length} conflict(s) need review below.` : ".");
              })}
            >
              <MessageSquare size={15} /> Migrate to new thread
            </button>
            <button
              className={secondaryButton}
              disabled={!threadId || pending !== ""}
              onClick={() => void act("export", async () => {
                const query = targetModel ? `&targetModel=${encodeURIComponent(targetModel)}` : "";
                const { package: pkg } = await api<{ package: unknown }>(
                  `/api/memory/migration?threadId=${threadId}${query}`,
                );
                downloadText(
                  `nexus-context-${selectedThread?.title ?? "thread"}.json`,
                  JSON.stringify(pkg, null, 2),
                );
                return "Migration package exported (SSO + approved facts, checksummed).";
              })}
            >
              <Download size={15} /> Export package
            </button>
            <button className={secondaryButton} onClick={() => onNavigate("workspace")}>
              Open workspace
            </button>
          </div>
          <p className="text-xs text-zinc-500">
            Only approved facts migrate; unreviewed and rejected facts stay behind. The target
            model is recorded as provenance — per-turn routing still picks the serving model.
          </p>
        </section>

        <section className="space-y-3 rounded-2xl border border-zinc-800/60 bg-surface p-5">
          <h3 className="flex items-center gap-2 font-medium text-zinc-100">
            <Camera size={17} className="text-indigo-300" /> Memory checkpoints (SM-08)
          </h3>
          {!checkpointsAvailable && (
            <p className="text-sm text-zinc-400">
              Checkpoints are not available on this deployment yet (migration pending).
            </p>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-56 flex-1 text-sm text-zinc-300">
              Label
              <input
                className={fieldClass}
                value={label}
                maxLength={100}
                placeholder="Before deadline move"
                onChange={(event) => setLabel(event.target.value)}
              />
            </label>
            <button
              className={solidButton}
              disabled={!threadId || !checkpointsAvailable || pending !== ""}
              onClick={() => void act("checkpoint", async () => {
                const { checkpoint } = await api<{ checkpoint: Checkpoint }>(
                  "/api/memory/checkpoints",
                  json("POST", { action: "create", threadId, label: label || undefined }),
                );
                setLabel("");
                return `Checkpoint “${checkpoint.label}” saved (${checkpoint.factCount} fact(s)${checkpoint.hasState ? ", with thread state" : ""}).`;
              })}
            >
              <Camera size={15} /> Create checkpoint
            </button>
          </div>
          {checkpointsAvailable && checkpoints.length === 0 && (
            <p className="text-sm text-zinc-400">No checkpoints for this conversation yet.</p>
          )}
          <ul className="space-y-2">
            {checkpoints.map((checkpoint) => (
              <li key={checkpoint.checkpointId}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-white/[0.06] p-3 text-sm">
                <span className="font-medium text-zinc-100">{checkpoint.label}</span>
                <span className="text-xs text-zinc-500">
                  {checkpoint.factCount} fact(s){checkpoint.hasState ? " · state" : ""} · {dateLabel(checkpoint.createdAt)}
                </span>
                <span className="ml-auto flex gap-2">
                  <button
                    className={secondaryButton}
                    disabled={pending !== ""}
                    onClick={() => void act("restore", async () => {
                      const { restored } = await api<{
                        restored: { restoredFacts: number; restoredState: boolean };
                      }>("/api/memory/checkpoints",
                        json("POST", { action: "restore", checkpointId: checkpoint.checkpointId }));
                      return `Restored “${checkpoint.label}”: ${restored.restoredFacts} fact(s)`
                        + `${restored.restoredState ? " and thread state" : ""}. Conversation turns were not rewound.`;
                    })}
                  >
                    <History size={14} /> Restore
                  </button>
                  <button
                    className={secondaryButton}
                    disabled={pending !== ""}
                    aria-label={`Delete checkpoint ${checkpoint.label}`}
                    onClick={() => void act("delete", async () => {
                      await api("/api/memory/checkpoints",
                        json("POST", { action: "delete", checkpointId: checkpoint.checkpointId }));
                      return `Checkpoint “${checkpoint.label}” deleted.`;
                    })}
                  >
                    <Trash2 size={14} />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className="space-y-3 rounded-2xl border border-zinc-800/60 bg-surface p-5">
          <h3 className="flex items-center gap-2 font-medium text-zinc-100">
            <Scale size={17} className="text-indigo-300" /> Fact conflicts (SM-09)
          </h3>
          {conflicts.length === 0 && (
            <p className="text-sm text-zinc-400">
              No contradictions in your memory facts. When a new fact disagrees with an approved
              one (same label, different value), it appears here for your decision.
            </p>
          )}
          <ul className="space-y-3">
            {conflicts.map((conflict) => (
              <li key={`${conflict.existing.factId}-${conflict.incoming.factId}`}
                className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 text-sm">
                <p className="text-zinc-200">
                  <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-xs text-zinc-300">
                    {conflict.kind} · {conflict.key}
                  </span>{" "}
                  Existing <strong>{conflict.existing.value}</strong> ({conflict.existing.status})
                  {" "}vs new <strong>{conflict.incoming.value}</strong> ({conflict.incoming.status})
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    className={secondaryButton}
                    disabled={pending !== ""}
                    onClick={() => void act("resolve", async () => {
                      await api("/api/memory/conflicts", json("POST", {
                        existingFactId: conflict.existing.factId,
                        incomingFactId: conflict.incoming.factId,
                        choice: "keep-existing",
                      }));
                      return `Kept ${conflict.existing.value}; the conflicting value was rejected.`;
                    })}
                  >
                    Keep {conflict.existing.value}
                  </button>
                  <button
                    className={solidButton}
                    disabled={pending !== ""}
                    onClick={() => void act("resolve", async () => {
                      await api("/api/memory/conflicts", json("POST", {
                        existingFactId: conflict.existing.factId,
                        incomingFactId: conflict.incoming.factId,
                        choice: "accept-incoming",
                      }));
                      return `Accepted ${conflict.incoming.value}; it supersedes the previous value.`;
                    })}
                  >
                    Accept {conflict.incoming.value}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
