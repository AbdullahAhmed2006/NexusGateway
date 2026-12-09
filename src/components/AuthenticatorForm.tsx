"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { KeyRound, ShieldCheck } from "lucide-react";
import { api, errorMessage, json } from "../lib/client";
import { fieldClass, secondaryButton, solidButton } from "../lib/ui";
import { Notice } from "./Notice";

type Enrollment = { qr: string; secret: string };

export function AuthenticatorForm({ active, remaining, onDone }: {
  active: boolean;
  remaining?: number;
  onDone: () => void;
}) {
  const [setup, setSetup] = useState<Enrollment | null>(null);
  const [regenerating, setRegenerating] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [pending, setPending] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");

  async function enroll() {
    setPending(true);
    setError("");
    try {
      setSetup(await api<Enrollment>("/api/auth/2fa", json("POST", { action: "enroll" })));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const result = await api<{ recoveryCodes: string[] }>("/api/auth/2fa", json("POST", {
        action: regenerating ? "regenerate" : "activate", code,
      }));
      setRecoveryCodes(result.recoveryCodes);
      setSetup(null);
      setRegenerating(false);
      setCode("");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  if (recoveryCodes) {
    return (
      <div className="space-y-4">
        <Notice tone="success">Authenticator ready. Save these one-time recovery codes somewhere private. They are shown once.</Notice>
        <ul aria-label="Recovery codes" className="grid gap-2 rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 font-mono text-xs text-zinc-200 sm:grid-cols-2">
          {recoveryCodes.map((item) => <li key={item}>{item}</li>)}
        </ul>
        <button className={solidButton} onClick={() => { setRecoveryCodes(null); onDone(); }}>I saved my codes</button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && <Notice tone="error">{error}</Notice>}
      {setup && (
        <div className="grid gap-4 sm:grid-cols-[auto_1fr] sm:items-center">
          <img src={setup.qr} width={168} height={168} className="rounded-xl bg-white" alt="Authenticator enrollment QR code" />
          <div className="min-w-0 space-y-2 text-sm text-zinc-300">
            <p>Scan this code with your authenticator app. You can also enter the setup key manually.</p>
            <p className="break-all rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 font-mono text-xs text-zinc-100" aria-label="Authenticator setup key">{setup.secret}</p>
          </div>
        </div>
      )}
      {(setup || regenerating) ? (
        <form onSubmit={verify} className="space-y-3">
          <label className="block text-sm text-zinc-200">Authenticator code
            <input className={fieldClass} value={code} onChange={(event) => setCode(event.target.value)} inputMode="numeric"
              autoComplete="one-time-code" minLength={6} maxLength={6} pattern="[0-9]{6}" required />
          </label>
          <button className={solidButton} disabled={pending} type="submit">
            <ShieldCheck size={17} /> {pending ? "Verifying…" : regenerating ? "Replace recovery codes" : "Verify and enable"}
          </button>
        </form>
      ) : active ? (
        <>
          <p className="text-sm text-zinc-300">Authenticator enabled. {remaining ?? 0} recovery codes remain.</p>
          <button className={secondaryButton} onClick={() => { setError(""); setRegenerating(true); }}><KeyRound size={16} /> Replace recovery codes</button>
        </>
      ) : (
        <button className={solidButton} disabled={pending} onClick={enroll}><ShieldCheck size={17} /> {pending ? "Preparing…" : "Set up authenticator"}</button>
      )}
    </div>
  );
}
