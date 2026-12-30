"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, LoaderCircle, LockKeyhole, Mail, Radio, ShieldCheck } from "lucide-react";
import { GitHubIcon, GoogleIcon } from "../components/BrandIcons";
import { Logo } from "../components/Logo";
import { Notice } from "../components/Notice";
import { ThemeControls } from "../components/ThemeControls";
import { api, errorMessage, json } from "../lib/client";
import { fieldClass, secondaryButton, solidButton } from "../lib/ui";

type Mode = "signin" | "signup" | "reset" | "verify";

export function LoginView({ mode, onSignedIn, onHelp, notice }: {
  mode: "local" | "hosted";
  onSignedIn: () => Promise<void>;
  onHelp: () => void;
  notice: string;
}) {
  const [action, setAction] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [emailTouched, setEmailTouched] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const local = mode === "local";
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const showEmailHint = emailTouched && email.length > 0;

  function switchAction(next: Mode) {
    setAction(next);
    setPassword("");
    setCode("");
    setMessage("");
    setError("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    setMessage("");
    try {
      if (action === "signin") {
        await api("/api/auth/login", json("POST", { email, password }));
        await onSignedIn();
      } else if (action === "verify") {
        await api("/api/auth/verify", json("POST", { email, code }));
        setCode("");
        setAction("signin");
        setMessage("Email verified. Sign in to open your workspace.");
      } else {
        const endpoint = action === "signup" ? "signup" : "reset-password";
        const result = await api<{ message: string }>(`/api/auth/${endpoint}`, json("POST", {
          email, ...(action === "signup" ? { password, full_name: name } : {}),
        }));
        setMessage(result.message);
        setPassword("");
        if (action === "signup") setAction("verify");
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  async function resend() {
    setPending(true);
    setError("");
    setMessage("");
    try {
      const result = await api<{ message: string }>("/api/auth/verify", json("POST", { email }));
      setMessage(result.message);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="relative min-h-dvh overflow-hidden bg-canvas text-zinc-100">
      <div aria-hidden="true" className="ng-orb ng-orb-a -top-40 right-0 h-[28rem] w-[28rem]" />
      <div aria-hidden="true" className="ng-orb ng-orb-b bottom-0 left-0 h-96 w-96" />
      <header className="relative z-10 mx-auto flex min-h-16 max-w-7xl flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-3 sm:px-9">
        <div className="flex items-center gap-3 font-semibold"><Logo size={25} /> Nexus Gateway</div>
        <div className="flex flex-wrap items-center gap-4">
          <ThemeControls compact />
          <button className={secondaryButton} onClick={onHelp}>Help &amp; examples</button>
        </div>
      </header>
      <main className="ng-stagger relative z-10 mx-auto grid max-w-6xl gap-8 px-5 py-8 sm:px-9 sm:py-14 lg:min-h-[calc(100dvh-4rem)] lg:grid-cols-[1.12fr_1fr] lg:items-center lg:gap-16">
        <section className="ng-glass relative order-2 overflow-hidden rounded-3xl p-6 sm:p-9 lg:order-none lg:p-11">
          <div aria-hidden="true" className="ng-orb ng-orb-a -right-28 -top-28 h-80 w-80" />
          <div className="relative">
            {local && <p className="mb-5 flex items-center gap-2 text-xs font-medium ng-accent-text"><Radio size={15} /> Local classroom demo</p>}
            <h1 className="max-w-sm text-balance text-[clamp(1.8rem,4vw,3.25rem)] font-semibold leading-[1.09] tracking-tight">A workspace for your prompts, files, and history</h1>
            <ul className="mt-7 space-y-4 text-sm text-zinc-300 lg:mt-9">
              <li className="flex items-start gap-3"><ShieldCheck size={18} className="shrink-0 ng-accent-text" /> Verify your email and protect access with an authenticator.</li>
              <li className="flex items-start gap-3"><LockKeyhole size={18} className="shrink-0 ng-accent-text" /> Resume your conversations after you sign in again.</li>
              <li className="flex items-start gap-3"><Radio size={18} className="shrink-0 ng-accent-text" /> Follow each response stream and inspect the selected route.</li>
            </ul>
          </div>
        </section>
        <section className="ng-glass order-1 rounded-3xl p-6 sm:p-8 lg:order-none">
          <h2 className="text-2xl font-semibold tracking-tight">{action === "signin" ? "Sign in" : action === "signup" ? "Create your account" : action === "verify" ? "Enter verification code" : "Reset your password"}</h2>
          <p className="mt-1 text-sm text-zinc-400">
            {action === "signin" ? "Continue to your workspace." : action === "signup" ? "Verify your email before signing in." : action === "verify" ? "Enter the 6-digit code sent to your email. The verification link in the same email also works." : "We’ll send a password reset link to your email."}
          </p>
          <div className="mt-5 space-y-3">
            {error && <Notice tone="error" id="login-error">{error}</Notice>}
            {message && <Notice tone="success">{message}</Notice>}
            {!error && !message && notice && <Notice>{notice}</Notice>}
          </div>
          <form className="mt-4 space-y-4" onSubmit={submit}>
            {action === "signup" && <label className="block text-sm text-zinc-300">Display name
              <input className={fieldClass} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} />
            </label>}
            <label className="block text-sm text-zinc-300">Email address
              <input className={`${fieldClass} ${showEmailHint ? (emailValid ? "!border-emerald-400/60" : "!border-amber-400/60") : ""}`} type="email" autoComplete="email" aria-invalid={error || (showEmailHint && !emailValid) ? true : undefined} aria-describedby={error ? "login-error" : undefined} value={email} onChange={(event) => setEmail(event.target.value)} onBlur={() => setEmailTouched(true)} required maxLength={254} placeholder={local ? "student@example.test" : "you@example.com"} />
              {showEmailHint && <span id="email-hint" role="status" className={`mt-2 block text-xs ${emailValid ? "text-emerald-300" : "text-amber-200"}`}>{emailValid ? "Email format looks good." : "Enter a complete email, like you@example.com."}</span>}
            </label>
            {action === "verify" && <label className="block text-sm text-zinc-300">6-digit code
              <input className={`${fieldClass} tracking-[0.35em]`} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} placeholder="123456" />
            </label>}
            {(action === "signin" || action === "signup") && <label className="block text-sm text-zinc-300">Password
              <span className="relative block">
                <input className={`${fieldClass} pr-11`} type={visible ? "text" : "password"} autoComplete={action === "signup" ? "new-password" : "current-password"} aria-invalid={error ? true : undefined} aria-describedby={error ? "login-error" : undefined} value={password}
                  required minLength={action === "signup" ? 12 : undefined} maxLength={128} onChange={(event) => setPassword(event.target.value)} />
                <button type="button" aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible(!visible)} className="absolute inset-y-0 right-0 mt-1.5 flex min-w-11 items-center justify-center px-3 text-zinc-400 hover:text-white">
                  {visible ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </span>
              {action === "signup" && <span role="status" className={`mt-2 block text-xs ${password.length >= 12 ? "text-emerald-300" : "text-zinc-400"}`}>{password.length >= 12 ? "Password length is good." : `At least 12 characters (${password.length}/12)`}</span>}
            </label>}
            <button type="submit" className={`${solidButton} w-full justify-center`} disabled={pending || (emailTouched && !emailValid)} aria-busy={pending}>
              {pending ? <><LoaderCircle size={16} aria-hidden="true" className="ng-spinner" /> Please wait…</> : action === "signin" ? "Sign in" : action === "signup" ? "Create account" : action === "verify" ? "Verify email" : "Send reset link"}
              {!pending && <ArrowRight size={16} />}
            </button>
          </form>
          <div className="mt-4 flex flex-wrap justify-between gap-3 text-xs">
            <button disabled={pending} className="ng-accent-text hover:underline" onClick={() => switchAction(action === "signin" ? "signup" : "signin")}>{action === "signin" ? "Create an account" : "Back to sign in"}</button>
            {action === "signin" && <button disabled={pending} className="ng-accent-text hover:underline" onClick={() => switchAction("reset")}>Forgot password?</button>}
            {(action === "signup" || action === "verify") && <button disabled={pending || !email} className="ng-accent-text hover:underline disabled:text-zinc-500" onClick={resend}>Resend code</button>}
            {action === "signin" && <button disabled={pending} className="ng-accent-text hover:underline" onClick={() => switchAction("verify")}>Enter verification code</button>}
          </div>
          {local ? (
            <div className="mt-6 border-t border-zinc-800 pt-4">
              <a className="inline-flex items-center gap-2 text-sm ng-accent-text hover:underline" href={`/demo-inbox?email=${encodeURIComponent(email)}`}>
                <Mail size={16} /> Open demo inbox
              </a>
              <p className="mt-1.5 text-xs text-zinc-400">Verification and reset messages stay in this local inbox. OAuth is available in hosted mode.</p>
            </div>
          ) : (action === "signin" || action === "signup") && (
            <div className="mt-6 grid grid-cols-2 gap-2 border-t border-zinc-800 pt-4">
              <a className={`${secondaryButton} justify-center`} href="/api/auth/oauth?provider=google"><GoogleIcon /> Google</a>
              <a className={`${secondaryButton} justify-center`} href="/api/auth/oauth?provider=github"><GitHubIcon /> GitHub</a>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
