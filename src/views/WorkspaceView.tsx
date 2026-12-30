"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Archive, ArrowUp, CircleStop, Download, Files, GitBranch, LoaderCircle, MessageSquare, Pencil, Pin, RotateCcw, Sparkles } from "lucide-react";
import { SkeletonRows } from "../components/Skeleton";
import { HoldButton } from "../components/HoldButton";
import { CodeBlock } from "../components/CodeBlock";
import { Notice } from "../components/Notice";
import { VoiceCapture } from "../components/VoiceCapture";
import { WorkspaceInspector } from "../components/WorkspaceInspector";
import { api, downloadText, errorMessage } from "../lib/client";
import { revisionLabel } from "../lib/prompt-revisions";
import { appendTranscript } from "../lib/voice-capture";
import type { CitationPreview, Intent, RouteTrace, Thread, Turn } from "../lib/types";
import { fieldClass, secondaryButton, solidButton } from "../lib/ui";
import { haptic } from "../lib/theme";

type Props = {
  thread: Thread | null;
  turns: Turn[];
  partial: Turn | null;
  loading: boolean;
  busy: boolean;
  error: string;
  failed: { prompt: string; intent: Intent | null } | null;
  onlineMode: "local" | "hosted";
  onSend: (prompt: string, intent: Intent | null, revisionOf?: string | null) => void;
  onCancel: () => void;
  onRetry: () => void;
  onThreadUpdate: (change: Partial<Pick<Thread, "title" | "pinned" | "archived">>) => Promise<void>;
};

const suggestions = [
  "Tell me what Nexus Gateway can do",
  "Write a Python example and then search the web",
  'Find "deadline" in my document',
  "Generate an image of a mountain at sunrise",
];

function showAnswer(answer: string) {
  const fence = new RegExp("\\x60\\x60\\x60([a-z0-9+#-]*)\\r?\\n([\\s\\S]*?)\\r?\\n\\x60\\x60\\x60", "gi");
  const rendered = [];
  let cursor = 0;
  for (const match of answer.matchAll(fence)) {
    const index = match.index ?? 0;
    if (index > cursor) rendered.push(<p key={cursor} className="whitespace-pre-wrap break-words text-sm leading-6 text-zinc-200">{answer.slice(cursor, index).trim()}</p>);
    rendered.push(<CodeBlock key={index + "-code"} language={match[1].toLowerCase()} code={match[2]} />);
    cursor = index + match[0].length;
  }
  if (cursor < answer.length) rendered.push(<p key={cursor} className="whitespace-pre-wrap break-words text-sm leading-6 text-zinc-200">{answer.slice(cursor).trim()}</p>);
  return rendered;
}

function Trace({ steps, version, repairedPlan }: RouteTrace) {
  if (!steps.length) return null;
  return (
    <details className="rounded-xl border border-indigo-300/15 bg-indigo-500/[0.06] p-4 backdrop-blur-md">
      <summary className="cursor-pointer text-sm font-medium text-indigo-200">
        Routing trace <span className="ml-1 text-xs font-normal text-zinc-400">{steps.length} {steps.length === 1 ? "step" : "steps"} · profile v{version}</span>
      </summary>
      {repairedPlan && <p className="mt-2 text-xs text-zinc-300">The router kept instructions that continue the previous task together.</p>}
      <ol className="mt-2 space-y-2">
        {steps.map((step, index) => <li key={step.id} className="rounded-lg border border-white/[0.07] bg-canvas/65 px-4 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-medium capitalize"><GitBranch size={15} className="text-indigo-300" /> {step.intent}</span>
            <span className={`text-xs capitalize ${["blocked", "failed"].includes(step.status) ? "text-amber-200" : "text-emerald-200"}`}>{step.status} · {step.durationMs} ms</span>
          </div>
          <p className="mt-1 text-xs text-zinc-300">{step.detail}{step.dependsOn.length ? ` · After step ${steps.findIndex((item) => item.id === step.dependsOn[0]) + 1}` : index ? " · Independent step" : ""}</p>
          <p className="mt-1 break-all font-mono text-xs text-zinc-400">{step.provider}{step.model ? ` · ${step.model}` : ""} · {step.profile}</p>
        </li>)}
      </ol>
    </details>
  );
}

export function WorkspaceView({ thread, turns, partial, loading, busy, error, failed, onlineMode, onSend, onCancel, onRetry, onThreadUpdate }: Props) {
  const [prompt, setPrompt] = useState("");
  const [intent, setIntent] = useState<Intent | "auto">("auto");
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState("");
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [inspector, setInspector] = useState(false);
  const [previews, setPreviews] = useState<Record<string, CitationPreview | "unavailable">>({});
  const [revising, setRevising] = useState<string | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const visible = partial && !turns.some((turn) => turn.request_id === partial.request_id) ? [...turns, partial] : turns;

  useEffect(() => {
    const container = scroll.current;
    if (container) container.scrollTop = container.scrollHeight;
  }, [turns.length, partial?.answer]);

  useEffect(() => { setRenaming(false); setConfirmArchive(false); setRevising(null); }, [thread?.id]);

  async function viewSource(key: string, documentId: string, excerpt: string, chunkId?: string) {
    try {
      const { preview } = await api<{ preview: CitationPreview }>(
        `/api/documents/${documentId}/preview?${chunkId ? `chunk=${encodeURIComponent(chunkId)}` : `q=${encodeURIComponent(excerpt.slice(0, 120))}`}`,
      );
      setPreviews((current) => ({ ...current, [key]: preview }));
    } catch (cause) {
      setPreviews((current) => ({ ...current, [key]: "unavailable" }));
      void errorMessage(cause);
    }
  }

  function send(event?: FormEvent) {
    event?.preventDefault();
    if (!prompt.trim() || busy || loading) return;
    haptic(14);
    onSend(prompt.trim(), intent === "auto" ? null : intent, revising);
    setPrompt("");
    setRevising(null);
  }

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="border-b border-white/[0.06] px-4 py-2 sm:px-8">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-end gap-2">
          <button type="button" className={secondaryButton} aria-expanded={inspector} onClick={() => setInspector(!inspector)}>
            <Files size={14} /> Inspector
          </button>
          {thread && (renaming ? (
            <form className="flex w-full flex-wrap items-center gap-2" onSubmit={(event) => {
              event.preventDefault();
              void onThreadUpdate({ title }).then(() => setRenaming(false), () => null);
            }}>
              <input className={`${fieldClass} !mt-0 min-w-0 flex-1`} required maxLength={100} aria-label="Conversation title" value={title} onChange={(event) => setTitle(event.target.value)} />
              <button className={solidButton} type="submit">Save title</button>
              <button className={secondaryButton} type="button" onClick={() => setRenaming(false)}>Cancel</button>
            </form>
          ) : <>
            <button className={secondaryButton} disabled={busy || loading} onClick={() => { setTitle(thread.title); setRenaming(true); }}>
              <Pencil size={14} /> Rename
            </button>
            <button className={secondaryButton} disabled={busy || loading} aria-pressed={thread.pinned} onClick={() => void onThreadUpdate({ pinned: !thread.pinned }).catch(() => null)}>
              <Pin size={14} /> {thread.pinned ? "Unpin" : "Pin"}
            </button>
            {confirmArchive ? <>
              <HoldButton label="Hold to archive" disabled={busy} onConfirm={() => void onThreadUpdate({ archived: true }).catch(() => null)} />
              <button className={secondaryButton} onClick={() => setConfirmArchive(false)}>Cancel</button>
            </> : <button className={secondaryButton} disabled={busy || loading} onClick={() => setConfirmArchive(true)}><Archive size={14} /> Archive</button>}
          </>)}
        </div>
      </div>
      {inspector && <WorkspaceInspector turns={turns} latest={visible.at(-1)} busy={busy} onClose={() => setInspector(false)} />}
      <div className="min-h-0 flex-1 overflow-y-auto" ref={scroll}>
        <div className="mx-auto flex min-h-full max-w-3xl flex-col px-4 py-6 sm:px-8 sm:py-8">
          {loading && <SkeletonRows label="Loading conversation" />}
          {!visible.length && !busy && !loading && (
            <section className="ng-enter my-auto py-8 text-center sm:py-16">
              <div className="ng-accent-bg ng-float mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl shadow-lg"><Sparkles size={26} /></div>
              <h2 className="text-2xl font-semibold tracking-tight">Start a conversation</h2>
              <p className="mx-auto mt-4 max-w-md text-sm leading-relaxed text-zinc-400">Ask anything, try a code example, generate an image, or search your uploaded documents. Open the routing trace to see which model answered.</p>
              <div className="ng-stagger mx-auto mt-8 grid max-w-lg gap-3 text-left">
                {suggestions.map((suggestion) => <button key={suggestion} onClick={() => { haptic(10); setPrompt(suggestion); textarea.current?.focus(); }}
                  className="ng-glass-soft ng-card-hover flex items-center gap-3 rounded-xl px-4 py-4 text-left text-sm text-zinc-200">
                  <MessageSquare size={16} className="ng-accent-text shrink-0" /> {suggestion}
                </button>)}
              </div>
            </section>
          )}
          <div className="min-w-0 space-y-6" aria-label="Conversation">
            {visible.map((turn) => <article key={turn.request_id} className="min-w-0 space-y-4">
              <div className="ml-auto w-fit max-w-[90%]">
                <div className="ng-accent-bg ng-enter whitespace-pre-wrap break-words rounded-2xl rounded-tr-md px-4 py-3 text-sm font-medium leading-6 shadow-lg">{turn.prompt}</div>
                {revisionLabel(visible, turn) && <p className="mt-1 text-right text-xs text-zinc-400">{revisionLabel(visible, turn)}</p>}
              </div>
              <div className="ng-glass ng-enter rounded-2xl p-4 sm:p-6">
                <p className="mb-4 flex items-center gap-2 text-base font-semibold text-zinc-100"><Sparkles size={16} className="ng-accent-text" /> Nexus Gateway</p>
                <div className="space-y-4">{turn.results?.length ? turn.results.map((result) => result.kind === "artifact" ? (
                  <button key={`${result.taskId}-artifact`} type="button" className={secondaryButton} onClick={() => downloadText(result.file.name, result.file.text)}>
                    <Download size={14} /> {result.summary}
                  </button>
                ) : (
                  <section key={result.taskId} className="space-y-2">
                    {turn.trace.steps.length > 1 && <h3 className="text-xs font-semibold capitalize text-indigo-200">{result.intent}</h3>}
                    <p className="whitespace-pre-wrap break-words text-sm leading-6 text-zinc-200">{result.summary}</p>
                    {result.kind === "image" && (
                      <figure className="space-y-2">
                        {/* Generated image artifact returned inline by Gemini. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={result.image.dataUrl} alt={result.summary} className="max-h-[32rem] w-auto max-w-full rounded-xl border border-white/[0.08]" />
                        <a href={result.image.dataUrl} download={result.image.name} className={secondaryButton}>
                          <Download size={14} /> Download image
                        </a>
                      </figure>
                    )}
                    {result.kind === "code" && <CodeBlock code={result.code} language={result.language} />}
                    {result.kind === "evidence" && <blockquote className="space-y-2 rounded-lg border border-zinc-700 px-4 py-2 text-sm">
                      <cite className="block break-words font-medium not-italic text-indigo-200">{result.source.name}</cite>
                      {result.source.location && <p className="text-xs text-zinc-400">
                        {result.source.location.section ? `Section: ${result.source.location.section} · ` : ""}Line {result.source.location.line}
                        {result.source.chunkId ? <span className="block break-all">Chunk {result.source.chunkId}</span> : null}
                      </p>}
                      <p className="whitespace-pre-wrap break-words text-zinc-300">{result.source.excerpt}</p>
                      <button type="button" className={secondaryButton}
                        onClick={() => void viewSource(`${turn.request_id}-${result.taskId}`, result.source.id, result.source.excerpt, result.source.chunkId)}>
                        View source
                      </button>
                      {previews[`${turn.request_id}-${result.taskId}`] === "unavailable" &&
                        <p role="status" className="text-xs text-amber-200">This source is unavailable. It may have been removed.</p>}
                      {typeof previews[`${turn.request_id}-${result.taskId}`] === "object" && (() => {
                        const preview = previews[`${turn.request_id}-${result.taskId}`] as CitationPreview;
                        return <div className="rounded-md border border-indigo-300/20 bg-canvas/60 p-3">
                          <p className="break-words font-medium text-indigo-100">{preview.title}</p>
                          <p className="mt-1 text-xs text-zinc-400">
                            {preview.location.section ? `Section: ${preview.location.section} · ` : ""}Line {preview.location.line} · Character {preview.location.characterOffset}
                          </p>
                          <p className="mt-2 whitespace-pre-wrap break-words text-zinc-300">{preview.excerpt}</p>
                        </div>;
                      })()}
                    </blockquote>}
                  </section>
                )) : showAnswer(turn.answer)}
                  <Trace {...turn.trace} />
                  {!busy && !partial &&
                    <button type="button" className={secondaryButton} onClick={() => { setPrompt(turn.prompt); setIntent(turn.trace.manual ?? "auto"); setRevising(turn.request_id); textarea.current?.focus(); }}><Pencil size={14} /> Revise prompt</button>}
                </div>
              </div>
            </article>)}
            {busy && <p role="status" aria-live="polite" className="ng-accent-text flex items-center gap-2 text-sm"><LoaderCircle size={16} aria-hidden="true" className="ng-spinner" /> Receiving response…</p>}
          </div>
        </div>
      </div>
      <div className="shrink-0 border-t border-white/[0.06] px-4 pb-4 pt-4 sm:px-8">
        <form onSubmit={send} className="mx-auto max-w-[44.5rem] space-y-2">
          {error && <Notice tone="error">{error}</Notice>}
          {failed && !busy && <div className="flex flex-wrap gap-2">
            <button type="button" className={secondaryButton} onClick={onRetry}><RotateCcw size={15} /> Retry last prompt</button>
            <button type="button" className={secondaryButton} onClick={() => { setPrompt(failed.prompt); setIntent(failed.intent ?? "auto"); setRevising(null); textarea.current?.focus(); }}>
              <Pencil size={14} /> Edit last prompt
            </button>
          </div>}
          {revising && <div className="flex flex-wrap items-center gap-2 text-xs text-indigo-200" role="status">
            <span>Revising an earlier prompt — sending saves a new revision and keeps the original.</span>
            <button type="button" className={secondaryButton} onClick={() => setRevising(null)}>Cancel revision</button>
          </div>}
          <div aria-busy={busy} className="ng-glass ng-composer rounded-2xl">
            <textarea ref={textarea} className="block w-full resize-y rounded-t-2xl bg-transparent px-4 py-4 text-sm text-zinc-100 outline-none placeholder:text-zinc-500"
              value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="Ask Nexus Gateway" aria-label="Ask Nexus Gateway"
              rows={2} maxLength={12000} onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); }
              }} />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] px-4 py-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <select aria-label="Routing intent" value={intent} onChange={(event) => setIntent(event.target.value as Intent | "auto")}
                  className="max-w-[65%] rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-2 text-xs text-zinc-200">
                  <option value="auto">Auto-route</option><option value="chat">Chat</option><option value="code">Code</option><option value="document">Document</option><option value="search">Web research</option><option value="media">Media</option>
                </select>
                <VoiceCapture disabled={busy || loading} onTranscript={(text) => {
                  setPrompt((current) => appendTranscript(current, text).slice(0, 12000));
                  textarea.current?.focus();
                }} />
              </div>
              {busy ? <button className={secondaryButton} type="button" onClick={onCancel}><CircleStop size={16} /> Stop</button>
                : <button className={`${solidButton} active:scale-[0.98]`} disabled={!prompt.trim() || loading} type="submit" title={!prompt.trim() ? "Type a prompt first" : "Send prompt"}><ArrowUp size={16} /> {loading ? "Loading…" : "Send"}</button>}
            </div>
          </div>
          <p className="text-center text-xs text-zinc-400">{onlineMode === "local" ? "Local workspace" : "Hosted workspace"} · Conversations are saved to your account.</p>
        </form>
      </div>
    </main>
  );
}
