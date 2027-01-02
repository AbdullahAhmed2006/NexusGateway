"use client";

import { useState } from "react";
import { ArrowLeft, Search } from "lucide-react";
import { fieldClass, secondaryButton } from "../lib/ui";

const topics = [
  { title: "Sign in, verify, or reset your password", text: "Create an account with a password of at least 12 characters. Open the verification message before signing in. Use Forgot password to request a one-time reset link. In the local demo, use the demo inbox. Google and GitHub sign-in require hosted provider configuration." },
  { title: "Try a code, document, search, or media prompt", text: "Try “Write a Python example.” Add “and then research sources” to see the ordered routing trace. The local route previews show which tasks could run. Web research and media generation need an active provider." },
  { title: "Upload documents and manage permissions", text: "Enable document ingestion in Privacy and upload a text or Markdown file you have permission to use. Enable document indexing to query a term in chat. For example, enter “Find \"deadline\" in my document.” Withdraw indexing to clear matching entries and keep files in Documents." },
  { title: "Find, rename, and pin your conversation", text: "Search by title or prompt in the sidebar. Open a thread and use its conversation controls to rename, pin, or archive it. Active conversations follow your account on the same Nexus installation." },
  { title: "Copy or download code", text: "Copy returns raw source without line numbers. Download saves the example with a language-specific extension. You can also select the text in the code block." },
  { title: "Use audio or a microphone", text: "Use the Voice button in the workspace composer to dictate a prompt where your browser supports speech recognition (such as Chrome or Edge). Recognition uses your browser's speech service, which may process audio through the browser vendor; the transcript lands in the composer for you to review before sending. Browsers without speech recognition show voice as unavailable — type prompts or paste a transcript there. Audio generation is still planned." },
  { title: "Payments and usage", text: "Live billing, subscriptions, and wallet transactions are planned. Local routing has no provider charge." },
  { title: "Delete a document or withdraw consent", text: "Use Remove in Documents to delete a file and its index. In Privacy you can withdraw individual choices. Conversation archive removes a thread from active search. Account-wide erasure is planned." },
];

export function HelpView({ onBack }: { onBack?: () => void }) {
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = topics.filter((topic) => words.every((word) => (topic.title + " " + topic.text).toLowerCase().includes(word)));
  const Tag = onBack ? "main" : "div";
  const Heading = onBack ? "h1" : "h2";
  return (
    <Tag className="min-h-0 flex-1 overflow-y-auto text-zinc-100">
      <div className="mx-auto max-w-4xl space-y-5 px-5 py-7 sm:px-8">
        {onBack && <button className={secondaryButton} onClick={onBack}><ArrowLeft size={16} /> Back to sign in</button>}
        <div>
          <Heading className="text-2xl font-semibold tracking-tight">Help &amp; examples</Heading>
          <label className="mt-4 block text-sm text-zinc-300">Search help
            <span className="relative block">
              <Search size={17} className="pointer-events-none absolute left-3 top-[1.1rem] text-zinc-400" />
              <input className={`${fieldClass} pl-9`} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Try password, consent, audio, or billing" />
            </span>
          </label>
        </div>
        {!matches.length && <p className="text-sm text-zinc-400">No help topics match your search.</p>}
        {matches.map((topic) => <section className="rounded-xl border border-white/[0.08] bg-surface p-4" key={topic.title}>
          <h2 className="font-medium">{topic.title}</h2>
          <p className="mt-2 text-sm leading-relaxed text-zinc-400">{topic.text}</p>
        </section>)}
      </div>
    </Tag>
  );
}