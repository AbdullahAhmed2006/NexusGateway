"use client";

import { useEffect, useRef, useState } from "react";
import { MailCheck } from "lucide-react";
import { Notice } from "@/src/components/Notice";
import { api, errorMessage, json } from "@/src/lib/client";
import { secondaryButton, solidButton } from "@/src/lib/ui";

export default function ConfirmLink() {
  const [link, setLink] = useState<{ token: string | null; purpose: string | null } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const parsed = useRef(false);
  useEffect(() => {
    if (parsed.current) return;
    parsed.current = true;
    const params = new URLSearchParams(window.location.hash.slice(1));
    setLink({ token: params.get("token"), purpose: params.get("purpose") });
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  async function confirm() {
    setPending(true);
    setError("");
    try {
      const result = await api<{ result: "verified" | "reset" }>("/api/auth/verify", json("POST", link));
      window.location.replace(result.result === "verified" ? "/?auth=verified" : "/");
    } catch (cause) {
      setError(errorMessage(cause));
      setPending(false);
    }
  }

  return (
    <main className="mx-auto mt-16 max-w-md px-5 text-zinc-100">
      <div className="space-y-4 rounded-2xl border border-zinc-800 bg-surface p-6">
        <MailCheck className="text-indigo-300" size={24} />
        <h1 className="text-2xl font-semibold">{link?.purpose === "reset" ? "Open password reset" : "Verify your email"}</h1>
        {error && <Notice tone="error">{error}</Notice>}
        {link && !link.token && <Notice tone="error">This link is incomplete. Request a new one.</Notice>}
        <div className="flex flex-wrap gap-2">
          <button className={solidButton} disabled={!link?.token || pending} onClick={confirm}>{pending ? "Checking…" : "Continue"}</button>
          <a className={secondaryButton} href="/">Back to sign in</a>
        </div>
      </div>
    </main>
  );
}
