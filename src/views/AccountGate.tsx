"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { AuthenticatorForm } from "../components/AuthenticatorForm";
import { Logo } from "../components/Logo";
import { Notice } from "../components/Notice";
import { api, errorMessage, json } from "../lib/client";
import { fieldClass, secondaryButton, solidButton } from "../lib/ui";

export function AccountGate({ level, onChanged, onSignedOut }: {
  level: "challenge" | "reenroll" | "reset";
  onChanged: () => Promise<void>;
  onSignedOut: (notice?: string) => Promise<void>;
}) {
  const [recovery, setRecovery] = useState(false);
  const [value, setValue] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (level === "reset" && value !== confirm) {
      setError("Enter the same password in both fields.");
      return;
    }
    setPending(true);
    setError("");
    try {
      if (level === "reset") {
        const result = await api<{ message: string }>("/api/auth/reset-password", json("PATCH", { password: value }));
        await onSignedOut(result.message);
      } else {
        await api("/api/auth/2fa", json("POST", { action: recovery ? "recover" : "verify", code: value }));
        await onChanged();
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }
  return (
    <main className="mx-auto max-w-lg px-5 pb-12 pt-12 text-zinc-100 sm:pt-20">
      <div className="mb-5 flex items-center gap-2 font-semibold"><Logo size={24} /> Nexus Gateway</div>
      <section className="space-y-5 rounded-2xl border border-white/[0.1] bg-surface p-6 sm:p-8">
        <ShieldCheck className="text-indigo-300" size={25} />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {level === "reset" ? "Choose a new password" : level === "reenroll" ? "Enroll a new authenticator" : recovery ? "Use a recovery code" : "Verify your authenticator"}
          </h1>
          <p className="mt-2 text-sm text-zinc-400">
            {level === "reset" ? "Use at least 12 characters. Changing your password signs out your other devices." :
              level === "reenroll" ? "Complete enrollment to restore access to your workspace." :
              recovery ? "Enter one of the codes you saved when setting up your authenticator." :
              "Enter the six-digit code from your authenticator app."}
          </p>
        </div>
        {error && <Notice tone="error">{error}</Notice>}
        {level === "reenroll" ? <AuthenticatorForm active={false} onDone={() => void onChanged().catch((cause) => setError(errorMessage(cause)))} /> : (
          <form onSubmit={submit} className="space-y-4">
            <label className="block text-sm text-zinc-200">
              {level === "reset" ? "New password" : recovery ? "Recovery code" : "Authenticator code"}
              <input className={fieldClass} type={level === "reset" ? "password" : "text"}
                autoComplete={level === "reset" ? "new-password" : recovery ? "off" : "one-time-code"}
                inputMode={level === "challenge" && !recovery ? "numeric" : undefined}
                pattern={level === "challenge" && !recovery ? "[0-9]{6}" : undefined}
                minLength={level === "reset" ? 12 : undefined} maxLength={level === "reset" ? 128 : recovery ? 40 : 6}
                required value={value} onChange={(event) => setValue(event.target.value)} />
            </label>
            {level === "reset" && <label className="block text-sm text-zinc-200">Confirm password
              <input className={fieldClass} type="password" autoComplete="new-password" required value={confirm} onChange={(event) => setConfirm(event.target.value)} />
            </label>}
            <button type="submit" className={solidButton} disabled={pending}>{pending ? "Checking…" : level === "reset" ? "Save new password" : "Continue"}</button>
          </form>
        )}
        <div className="flex flex-wrap gap-3">
          <button className={secondaryButton} disabled={pending} onClick={() => void onSignedOut().catch((cause) => setError(errorMessage(cause)))}>
            <ArrowLeft size={16} /> Back to sign in
          </button>
          {level === "challenge" && <button className="text-sm text-indigo-200 hover:underline" disabled={pending}
            onClick={() => { setRecovery(!recovery); setValue(""); setError(""); }}>{recovery ? "Use authenticator instead" : "Use a recovery code"}</button>}
        </div>
      </section>
    </main>
  );
}
