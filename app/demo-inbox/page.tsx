"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { ArrowLeft, Mail, RefreshCw } from "lucide-react";
import { Notice } from "@/src/components/Notice";
import { api, dateLabel, errorMessage } from "@/src/lib/client";
import { fieldClass, secondaryButton, solidButton } from "@/src/lib/ui";

type Mail = { id: string; subject: string; action_url: string | null; created_at: string };

export default function DemoInbox() {
  const [email, setEmail] = useState("");
  const [mail, setMail] = useState<Mail[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function load(address: string) {
    setLoading(true);
    setMail([]);
    setError("");
    try {
      const result = await api<{ mail: Mail[] }>(`/api/demo-inbox?email=${encodeURIComponent(address)}`);
      setMail(result.mail);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const address = new URL(window.location.href).searchParams.get("email") ?? "";
    setEmail(address);
    if (address) void load(address);
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void load(email);
  }

  return (
    <main className="mx-auto max-w-2xl px-5 py-10 text-zinc-100">
      <a className={secondaryButton} href="/"><ArrowLeft size={16} /> Back to Nexus Gateway</a>
      <div className="mt-8 rounded-2xl border border-zinc-800 bg-surface p-5 sm:p-8">
        <h1 className="flex items-center gap-3 text-2xl font-semibold"><Mail className="text-indigo-300" size={21} /> Demo inbox</h1>
        <p className="mt-2 text-sm text-zinc-400">Use a test address such as student@example.test. Messages are available on this computer for one day.</p>
        <form onSubmit={submit} className="my-5 flex flex-wrap items-end gap-2">
          <label className="min-w-[12rem] flex-1 text-sm text-zinc-200">Test email address
            <input className={fieldClass} type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
          </label>
          <button className={solidButton} type="submit" disabled={loading}><RefreshCw size={16} /> {loading ? "Checking…" : "Check messages"}</button>
        </form>
        {error && <Notice tone="error">{error}</Notice>}
        {!error && !loading && !mail.length && <p className="rounded-lg border border-dashed border-zinc-700 p-4 text-sm text-zinc-400">No messages to show.</p>}
        <ul className="space-y-2">
          {mail.map((message) => <li className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 p-3" key={message.id}>
            <div><p className="text-sm text-zinc-100">{message.subject}</p><p className="mt-1 text-xs text-zinc-400">{dateLabel(message.created_at)}</p></div>
            {message.action_url && <a href={message.action_url} rel="noreferrer" className={secondaryButton}>Open link</a>}
          </li>)}
        </ul>
      </div>
    </main>
  );
}
