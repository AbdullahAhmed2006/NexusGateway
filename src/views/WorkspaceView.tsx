"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Archive, ArrowUp, Check, CircleStop, Code2, Download, FileSearch, Files, GitBranch, Globe, ImagePlus, LoaderCircle, MessageSquare, Paperclip, Pencil, Pin, Plus, RotateCcw, Sparkles, Waypoints, X } from "lucide-react";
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

const routingOptions: { value: Intent | "auto"; label: string; hint: string }[] = [
  { value: "auto", label: "Auto-route", hint: "Nexus picks the right worker" },
  { value: "chat", label: "Chat", hint: "General conversation" },
  { value: "code", label: "Code", hint: "Coding model" },
  { value: "document", label: "Document", hint: "Your uploaded documents" },
  { value: "search", label: "Web research", hint: "Live web with sources" },
  { value: "media", label: "Media", hint: "Image generation" },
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
    <details className="rounded-2xl border border-[#262626] bg-[#0a0a0a] p-5">
      <summary className="cursor-pointer text-sm font-medium text-white">
        Routing trace <span className="ml-1 text-xs font-normal text-zinc-400">{steps.length} {steps.length === 1 ? "step" : "steps"} · profile v{version}</span>
      </summary>
      {repairedPlan && <p className="mt-2 text-xs text-zinc-300">The router kept instructions that continue the previous task together.</p>}
      <ol className="mt-2 space-y-2">
        {steps.map((step, index) => <li key={step.id} className="rounded-lg border border-white/[0.07] bg-canvas/65 px-4 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-medium capitalize"><GitBranch size={15} className="ng-accent-text" /> {step.intent}</span>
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
  const [plusMenu, setPlusMenu] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadRights, setUploadRights] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState("");
  const [uploadError, setUploadError] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const plusButton = useRef<HTMLButtonElement>(null);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const visible = partial && !turns.some((turn) => turn.request_id === partial.request_id) ? [...turns, partial] : turns;

  useEffect(() => {
    const container = scroll.current;
    if (container) container.scrollTop = container.scrollHeight;
  }, [turns.length, partial?.answer]);

  useEffect(() => { setRenaming(false); setConfirmArchive(false); setRevising(null); }, [thread?.id]);

  useEffect(() => {
    if (!plusMenu) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (!plusMenuRef.current?.contains(target) && !plusButton.current?.contains(target)) setPlusMenu(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") { setPlusMenu(false); plusButton.current?.focus(); }
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("pointerdown", onPointerDown); document.removeEventListener("keydown", onKeyDown); };
  }, [plusMenu]);

  useEffect(() => {
    const el = textarea.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [prompt]);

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

  function chooseTool(next: Intent, starter: string) {
    haptic(10);
    setIntent(next);
    setPlusMenu(false);
    if (!prompt.trim()) setPrompt(starter);
    textarea.current?.focus();
  }

  async function uploadDocument() {
    if (!uploadFile || !uploadRights || uploading) return;
    setUploading(true);
    setUploadError("");
    setUploadMessage("");
    try {
      const body = new FormData();
      body.set("document", uploadFile);
      body.set("rights", "yes");
      await api("/api/documents", { method: "POST", body });
      setUploadMessage(`"${uploadFile.name}" uploaded. Ask a question about it below.`);
      setUploadFile(null);
      setUploadRights(false);
      if (fileInput.current) fileInput.current.value = "";
      setIntent("document");
      textarea.current?.focus();
    } catch (cause) {
      setUploadError(errorMessage(cause));
    } finally {
      setUploading(false);
    }
  }

  function menuKeyDown(event: React.KeyboardEvent) {
    const items = Array.from(plusMenuRef.current?.querySelectorAll<HTMLButtonElement>("[role='menuitem'], [role='menuitemradio']") ?? []);
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") { event.preventDefault(); setPlusMenu(false); plusButton.current?.focus(); }
    else if (event.key === "ArrowDown") { event.preventDefault(); items[(index + 1) % items.length]?.focus(); }
    else if (event.key === "ArrowUp") { event.preventDefault(); items[(index - 1 + items.length) % items.length]?.focus(); }
    else if (event.key === "Home") { event.preventDefault(); items[0]?.focus(); }
    else if (event.key === "End") { event.preventDefault(); items.at(-1)?.focus(); }
    else if (event.key === "Tab") setPlusMenu(false);
  }

  const empty = !visible.length && !busy && !loading;

  const composer = (
    <form onSubmit={send} className="relative w-full">
      {error && <div className="mb-2"><Notice tone="error">{error}</Notice></div>}
      {uploadError && <div className="mb-2"><Notice tone="error">{uploadError}</Notice></div>}
      {uploadMessage && <div className="mb-2"><Notice tone="success">{uploadMessage}</Notice></div>}
      {failed && !busy && <div className="mb-2 flex flex-wrap gap-2">
        <button type="button" className={secondaryButton} onClick={onRetry}><RotateCcw size={15} /> Retry last prompt</button>
        <button type="button" className={secondaryButton} onClick={() => { setPrompt(failed.prompt); setIntent(failed.intent ?? "auto"); setRevising(null); textarea.current?.focus(); }}>
          <Pencil size={14} /> Edit last prompt
        </button>
      </div>}
      {revising && <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-indigo-200" role="status">
        <span>Revising an earlier prompt — sending saves a new revision and keeps the original.</span>
        <button type="button" className={secondaryButton} onClick={() => setRevising(null)}>Cancel revision</button>
      </div>}
      {uploadFile && (
        <div className="mb-2 rounded-3xl border border-[#262626] bg-[#141414] p-4" role="group" aria-label="Confirm document upload">
          <p className="flex items-center gap-2 text-sm text-white"><Paperclip size={15} className="shrink-0" /> <span className="min-w-0 break-all">{uploadFile.name}</span></p>
          <label className="mt-3 flex min-h-11 items-start gap-2 text-sm text-zinc-300">
            <input type="checkbox" className="mt-1 size-4 shrink-0 accent-white" checked={uploadRights} onChange={(event) => setUploadRights(event.target.checked)} />
            I own this document or have permission to upload it.
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className={solidButton} disabled={!uploadRights || uploading} onClick={() => void uploadDocument()}>{uploading ? "Uploading…" : "Upload document"}</button>
            <button type="button" className={secondaryButton} disabled={uploading} onClick={() => { setUploadFile(null); setUploadRights(false); if (fileInput.current) fileInput.current.value = ""; }}>Cancel</button>
          </div>
        </div>
      )}
      <input ref={fileInput} type="file" className="sr-only" aria-label="Choose a document to upload"
        accept=".txt,.md,.pdf,.ts,.tsx,.js,.jsx,.mjs,.json,.py,.java,.c,.cpp,.h,.cs,.go,.rs,.html,.css,.sql,.yml,.yaml"
        onChange={(event) => { const file = event.target.files?.[0] ?? null; setUploadFile(file); setUploadRights(false); setUploadError(""); setUploadMessage(""); }} />
      {plusMenu && (
        <div ref={plusMenuRef} role="menu" aria-label="Add to prompt" onKeyDown={menuKeyDown}
          className={`ng-enter absolute left-0 z-30 max-h-[70vh] w-72 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-3xl border border-[#262626] bg-[#1a1a1a] p-2 shadow-2xl shadow-black/60 ${!visible.length && !busy && !loading ? "top-full mt-3" : "bottom-full mb-3"}`}>
          {[
            { icon: Paperclip, label: "Upload document", hint: "Text, Markdown or PDF up to 5 MB", action: () => { setPlusMenu(false); fileInput.current?.click(); } },
            { icon: Globe, label: "Search the web", hint: "Live results with sources", action: () => chooseTool("search", "Search the web for ") },
            { icon: ImagePlus, label: "Create image", hint: "Generate with Gemini", action: () => chooseTool("media", "Generate an image of ") },
            { icon: FileSearch, label: "Ask my documents", hint: "Answers with citations", action: () => chooseTool("document", 'Find "" in my document') },
            { icon: Code2, label: "Write code", hint: "Routed to the coding model", action: () => chooseTool("code", "Write code to ") },
          ].map((item) => (
            <button key={item.label} type="button" role="menuitem" onClick={item.action}
              className="flex min-h-11 w-full items-center gap-3 rounded-2xl px-3 py-1 text-left sm:min-h-11 sm:py-2 transition hover:bg-white/[0.07] focus-visible:bg-white/[0.07] focus-visible:outline-none">
              <item.icon size={19} className="shrink-0 text-zinc-200" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block text-[15px] text-white">{item.label}</span>
                <span className="hidden text-xs text-[#a3a3a3] sm:block">{item.hint}</span>
              </span>
            </button>
          ))}
          <div className="mx-2 my-2 border-t border-white/[0.08]" role="separator" />
          <p className="flex items-center gap-2 px-3 pb-1 pt-1 text-xs font-medium uppercase tracking-wide text-[#a3a3a3]"><Waypoints size={13} aria-hidden="true" /> Routing</p>
          <div role="group" aria-label="Routing intent" className="grid grid-cols-2 gap-1">
            {routingOptions.map((option) => (
              <button key={option.value} type="button" role="menuitemradio" aria-checked={intent === option.value}
                onClick={() => { haptic(8); setIntent(option.value); setPlusMenu(false); textarea.current?.focus(); }}
                className="flex min-h-11 w-full items-center gap-1.5 rounded-xl px-2 py-1.5 text-left transition hover:bg-white/[0.07] focus-visible:bg-white/[0.07] focus-visible:outline-none">
                <span className="grid size-4 shrink-0 place-items-center">{intent === option.value && <Check size={16} className="text-white" aria-hidden="true" />}</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm text-white">{option.label}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
      <div aria-busy={busy} className="ng-composer flex items-end gap-0.5 rounded-[20px] border border-[#262626] bg-[#1a1a1a] p-[2px] transition focus-within:border-[#404040] sm:gap-1 sm:rounded-[32px] sm:p-2">
        <button ref={plusButton} type="button" aria-label="Add document or tool" aria-haspopup="menu" aria-expanded={plusMenu}
          onClick={() => { haptic(8); setPlusMenu(!plusMenu); }}
          className="grid size-11 shrink-0 place-items-center rounded-full text-zinc-100 transition hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
          {plusMenu ? <X size={15} className="sm:size-[22px]" /> : <Plus size={15} className="sm:size-[22px]" />}
        </button>
        {intent !== "auto" && (
          <span className="mb-1 flex shrink-0 items-center gap-1 self-center rounded-full border border-[#333] py-0.5 pl-2 pr-1 text-[11px] text-zinc-200 sm:text-xs">
            <Waypoints size={11} aria-hidden="true" /> {routingOptions.find((o) => o.value === intent)?.label}
            <button type="button" aria-label="Reset routing to Auto-route" onClick={() => setIntent("auto")} className="-my-3 grid size-11 shrink-0 place-items-center rounded-full hover:bg-white/10 focus-visible:outline focus-visible:outline-2"><X size={11} /></button>
          </span>
        )}
        <textarea ref={textarea} rows={1}
          className="max-h-32 min-w-0 flex-1 resize-none bg-transparent px-0.5 py-2 text-[13px] leading-5 text-white outline-none placeholder:text-[#a3a3a3] sm:px-1 sm:py-2.5 sm:text-[16px] sm:leading-6"
          value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="Ask Nexus Gateway" aria-label="Ask Nexus Gateway"
          maxLength={12000} onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); }
          }} />
        <VoiceCapture variant="icon" disabled={busy || loading} onTranscript={(text) => {
          setPrompt((current) => appendTranscript(current, text).slice(0, 12000));
          textarea.current?.focus();
        }} />
        {busy
          ? <button type="button" aria-label="Stop generating" onClick={onCancel} className="grid size-11 shrink-0 place-items-center rounded-full text-black transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 sm:size-11"><span className="grid size-7 place-items-center rounded-full bg-white transition hover:bg-zinc-200 sm:size-11"><CircleStop size={14} className="sm:size-5" /></span></button>
          : <button type="submit" aria-label="Send prompt" disabled={!prompt.trim() || loading} title={!prompt.trim() ? "Type a prompt first" : "Send prompt"}
              className="grid size-11 shrink-0 place-items-center rounded-full text-black transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-35 active:scale-[0.96] sm:size-11"><span className="grid size-7 place-items-center rounded-full bg-white transition hover:bg-zinc-200 sm:size-11"><ArrowUp size={14} className="sm:size-5" /></span></button>}
      </div>
    </form>
  );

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
          {empty && (
            <section className="ng-enter relative my-auto w-full py-6 text-center sm:py-16" aria-label="Start a conversation">
              <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 -z-0 h-72 w-[36rem] max-w-full -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(59,91,219,0.28),rgba(124,58,237,0.12),transparent)] blur-2xl" />
              <div className="relative">
                <h2 className="text-[26px] font-normal leading-tight tracking-tight text-white sm:text-[44px]">Where should we start?</h2>
                <p className="mx-auto mt-2 max-w-xl text-sm leading-[1.55] text-[#a3a3a3] sm:mt-3 sm:text-[16px] sm:leading-[1.6]">One gateway for chat, code, documents, search and images — routed to the right model, with a trace you can inspect.</p>
                <div className="mx-auto mt-4 max-w-[calc(100%-1.5rem)] text-left sm:mt-8 sm:max-w-3xl">{composer}</div>
                <div className="ng-stagger mx-auto mt-3 max-w-[calc(100%-1.5rem)] text-left sm:mt-6 sm:max-w-3xl">
                  {suggestions.map((suggestion) => <button key={suggestion} onClick={() => { haptic(10); setPrompt(suggestion); textarea.current?.focus(); }}
                    className="flex min-h-11 w-full items-center gap-3 rounded-2xl px-3 py-1.5 text-left text-sm text-zinc-200 sm:py-2 sm:text-[15px] transition hover:bg-white/[0.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                    <MessageSquare size={17} className="shrink-0 text-[#a3a3a3]" aria-hidden="true" /> {suggestion}
                  </button>)}
                </div>
              </div>
            </section>
          )}
          <div className="min-w-0 space-y-6" aria-label="Conversation">
            {visible.map((turn) => <article key={turn.request_id} className="min-w-0 space-y-4">
              <div className="ml-auto w-fit max-w-[90%]">
                <div className="ng-enter whitespace-pre-wrap break-words rounded-3xl rounded-tr-md bg-white px-5 py-3 text-sm font-medium leading-6 text-black">{turn.prompt}</div>
                {revisionLabel(visible, turn) && <p className="mt-1 text-right text-xs text-zinc-400">{revisionLabel(visible, turn)}</p>}
              </div>
              <div className="ng-glass ng-enter rounded-3xl p-5 sm:p-7">
                <p className="mb-4 flex items-center gap-2 text-base font-medium text-white"><Sparkles size={16} className="ng-accent-text" /> Nexus Gateway</p>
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
      {!empty && (
        <div className="shrink-0 px-4 pb-4 pt-2 sm:px-8">
          <div className="mx-auto max-w-3xl">
            {composer}
            <p className="mt-2 text-center text-xs text-zinc-400">{onlineMode === "local" ? "Local workspace" : "Hosted workspace"} · Conversations are saved to your account.</p>
          </div>
        </div>
      )}
    </main>
  );
}
