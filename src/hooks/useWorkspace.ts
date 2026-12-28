"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage, json, RequestError } from "../lib/client";
import { receiveEvents } from "../lib/sse";
import type { Intent, TaskResult, Thread, TraceStep, Turn } from "../lib/types";

type Run = { threadId: string; requestId: string; prompt: string; intent: Intent | null; needsThread: boolean; revisionOf: string | null };

function replaceThreadLink(id?: string) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("thread", id);
  else url.searchParams.delete("thread");
  window.history.replaceState(null, "", url);
}

export function useWorkspace(checkSession: () => Promise<void>) {
  const [query, setQuery] = useState("");
  const [revision, setRevision] = useState(0);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [thread, setThread] = useState<Thread | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [partial, setPartial] = useState<Turn | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [failed, setFailed] = useState<Run | null>(null);
  const download = useRef<AbortController | null>(null);
  const selection = useRef<AbortController | null>(null);
  const currentRun = useRef(false);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);

  const report = useCallback((cause: unknown, fallback?: string) => {
    setError(errorMessage(cause, fallback));
    if (cause instanceof RequestError && cause.status === 401) void checkSession().catch(() => null);
  }, [checkSession]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void api<{ threads: Thread[] }>(`/api/threads?q=${encodeURIComponent(query)}`, { signal: controller.signal })
        .then((result) => setThreads(result.threads))
        .catch((cause) => { if (!controller.signal.aborted) report(cause); });
    }, query ? 140 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, report, revision]);

  const open = useCallback(async (id: string | null) => {
    if (currentRun.current) return;
    selection.current?.abort();
    setError("");
    setPartial(null);
    setFailed(null);
    if (!id) {
      setThread(null);
      setTurns([]);
      setLoading(false);
      replaceThreadLink();
      return;
    }
    const controller = new AbortController();
    selection.current = controller;
    setLoading(true);
    try {
      const result = await api<{ thread: Thread; turns: Turn[] }>(`/api/threads/${id}`, { signal: controller.signal });
      setThread(result.thread);
      setTurns(result.turns);
      replaceThreadLink(id);
    } catch (cause) {
      if (!controller.signal.aborted) report(cause);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [report]);

  useEffect(() => {
    const saved = new URL(window.location.href).searchParams.get("thread");
    if (saved && /^[a-f0-9-]{36}$/i.test(saved)) void open(saved);
    return () => { selection.current?.abort(); download.current?.abort(); };
  }, [open]);

  async function execute(run: Run) {
    if (currentRun.current) return;
    currentRun.current = true;
    setBusy(true);
    setError("");
    setFailed(null);
    setPartial(null);
    const controller = new AbortController();
    download.current = controller;
    try {
      if (run.needsThread) {
        const result = await api<{ thread: Thread }>("/api/threads", {
          ...json("POST", { id: run.threadId, title: run.prompt.slice(0, 70) }), signal: controller.signal,
        });
        setThread(result.thread);
        replaceThreadLink(result.thread.id);
        refresh();
      }
      const response = await fetch(`/api/threads/${run.threadId}/turns`, {
        ...json("POST", { requestId: run.requestId, prompt: run.prompt, intent: run.intent, revisionOf: run.revisionOf }), signal: controller.signal,
      });
      const output: { turn: Turn | null } = { turn: null };
      await receiveEvents(response, (type, data) => {
        if (type === "turn") {
          const metadata = data as Omit<Turn, "answer">;
          output.turn = { ...metadata, answer: "", trace: { ...metadata.trace, steps: [] } };
        } else if (output.turn && type === "trace") {
          output.turn = { ...output.turn, trace: { ...output.turn.trace, steps: [...output.turn.trace.steps, data as TraceStep] } };
        } else if (output.turn && type === "delta") {
          output.turn = { ...output.turn, answer: output.turn.answer + (data as { text: string }).text };
        } else if (output.turn && type === "results") {
          output.turn = { ...output.turn, results: data as TaskResult[] };
        } else if (type === "error") {
          throw new RequestError(503, (data as { message: string }).message);
        }
        if (output.turn) setPartial(output.turn);
      });
      const persisted = output.turn;
      if (!persisted) throw new Error("The stream did not return a saved response.");
      setTurns((history) => [...history.filter((item) => item.request_id !== persisted.request_id), persisted]);
      refresh();
    } catch (cause) {
      if (controller.signal.aborted) setError("Stopped receiving. You can retry or edit the last prompt.");
      else report(cause, "The response stream was interrupted. Retry to load the saved response.");
      setFailed(run);
    } finally {
      currentRun.current = false;
      download.current = null;
      setBusy(false);
      setPartial(null);
    }
  }

  function send(prompt: string, intent: Intent | null, revisionOf: string | null = null) {
    // A revision is a new request (new requestId) linked to the saved turn
    // it revises; retrying it reuses that requestId, so the server replays
    // the saved revision instead of dispatching twice.
    void execute({ threadId: thread?.id ?? crypto.randomUUID(), requestId: crypto.randomUUID(), prompt, intent, needsThread: !thread, revisionOf: thread ? revisionOf : null });
  }

  async function update(change: Partial<Pick<Thread, "title" | "pinned" | "archived">>) {
    if (!thread) return;
    setError("");
    try {
      const result = await api<{ thread: Thread }>(`/api/threads/${thread.id}`, json("PATCH", change));
      if (result.thread.archived) await open(null);
      else setThread(result.thread);
      refresh();
    } catch (cause) {
      report(cause);
      throw cause;
    }
  }

  return {
    threads, query, setQuery, thread, turns, partial, loading, busy, error, failed, open, send, update,
    cancel: () => download.current?.abort(), retry: () => { if (failed) void execute(failed); },
  };
}
