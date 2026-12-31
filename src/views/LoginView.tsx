"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ArrowRight, Brain, Eye, EyeOff, FileSearch, GitBranch, ImagePlus, LoaderCircle, LockKeyhole, Mail, Radio, Search, ShieldCheck, Sparkles } from "lucide-react";
import { GitHubIcon, GoogleIcon } from "../components/BrandIcons";
import { Logo } from "../components/Logo";
import { Notice } from "../components/Notice";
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

  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const els = rootRef.current?.querySelectorAll(".ng-reveal");
    if (!els?.length) return;
    const io = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("ng-in"); io.unobserve(e.target); } }), { threshold: 0.12 });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
  function goAuth(next: Mode) {
    switchAction(next);
    document.getElementById("auth")?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  return (
    <div ref={rootRef} className="relative min-h-dvh bg-[#050505] text-white antialiased">
      <header className="relative z-10 mx-auto flex min-h-16 max-w-[1200px] flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-8">
        <div className="flex items-center gap-3 text-[17px] font-medium text-white"><Logo size={32} /> Nexus Gateway</div>
        <div className="flex flex-wrap items-center gap-4">
          <button className={secondaryButton} onClick={onHelp}>Help &amp; examples</button>
        </div>
      </header>
      <main className="relative z-10 mx-auto max-w-[1200px] px-5 sm:px-8">
        <section className="grid items-center gap-12 pb-16 pt-10 sm:pt-16 lg:grid-cols-[1.15fr_1fr] lg:gap-16 lg:pb-24 lg:pt-24">
          <div className="ng-enter">
            {local && <p className="mb-6 flex items-center gap-2 text-sm text-[#a3a3a3]"><Radio size={15} /> Local classroom demo</p>}
            <h1 className="text-balance text-[44px] font-normal leading-[1.05] tracking-tight text-white sm:text-[64px] lg:text-[72px]">One gateway for every AI task</h1>
            <p className="mt-6 max-w-xl text-[17px] leading-[1.6] text-[#a3a3a3]">Nexus Gateway routes your prompt to the right model for chat, code, documents, search and images — and shows you exactly which model answered, every time.</p>
            <div className="mt-9 flex flex-wrap gap-3">
              <button className={`${solidButton} px-7`} onClick={() => goAuth("signin")}>Sign in <ArrowRight size={16} /></button>
              <button className={`${secondaryButton} px-7`} onClick={() => goAuth("signup")}>Create account</button>
            </div>
            <p className="mt-6 flex items-center gap-2 text-sm text-[#a3a3a3]"><LockKeyhole size={15} /> Email verification, Google and GitHub sign-in, authenticator protection.</p>
          </div>
          <section id="auth" className="rounded-3xl border border-[#262626] bg-[#141414] p-6 sm:p-8">
          <h2 className="text-[28px] font-normal tracking-tight text-white">{action === "signin" ? "Sign in" : action === "signup" ? "Create your account" : action === "verify" ? "Enter verification code" : "Reset your password"}</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-[#a3a3a3]">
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
            {(action === "signup" || action === "verify") && <button disabled={pending || !email} className="ng-accent-text hover:underline disabled:text-zinc-400" onClick={resend}>Resend code</button>}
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
        </section>

        <section aria-label="Nexus Gateway workspace preview" className="ng-reveal relative overflow-hidden rounded-3xl border border-[#262626] bg-[#141414] p-4 sm:p-8">
          <div aria-hidden="true" className="ng-hero-art absolute inset-0 opacity-70" />
          <div className="relative mx-auto max-w-3xl rounded-3xl border border-[#262626] bg-[#050505]/90 p-6 sm:p-8">
            <p className="flex items-center gap-2 text-sm text-[#a3a3a3]"><Sparkles size={15} /> Nexus Gateway</p>
            <p className="mt-5 text-xl font-normal leading-relaxed text-white">Write a Python calculator, then search the web for today&apos;s exchange rate.</p>
            <div className="mt-6 space-y-3">
              <p className="flex items-center justify-between rounded-2xl border border-[#262626] bg-[#141414] px-5 py-4 text-sm text-[#a3a3a3]"><span className="text-white">Code step</span> Gemini · complete</p>
              <p className="flex items-center justify-between rounded-2xl border border-[#262626] bg-[#141414] px-5 py-4 text-sm text-[#a3a3a3]"><span className="text-white">Web research step</span> Grounded search · sources cited</p>
              <p className="flex items-center justify-between rounded-2xl border border-[#262626] bg-[#141414] px-5 py-4 text-sm text-[#a3a3a3]"><span className="text-white">Routing trace</span> Provider and model shown honestly</p>
            </div>
          </div>
        </section>

        <section className="py-24 lg:py-36">
          <h2 className="ng-reveal max-w-2xl text-[36px] font-normal leading-[1.1] tracking-tight text-white sm:text-[48px]">Built to route, remember and show its work</h2>
          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <article className="ng-reveal ng-card-hover rounded-3xl border border-[#262626] bg-[#141414] p-8 sm:col-span-2">
              <GitBranch size={22} className="text-white" aria-hidden="true" />
              <h3 className="mt-5 text-xl font-normal text-white">Smart routing</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-[#a3a3a3]">Every prompt is split into steps and sent to the right model — chat, code, search or media — with a trace you can inspect.</p>
            </article>
            <article className="ng-reveal ng-card-hover rounded-3xl border border-[#262626] bg-[#141414] p-8 ">
              <Sparkles size={22} className="text-white" aria-hidden="true" />
              <h3 className="mt-5 text-xl font-normal text-white">Chat & code with Gemini</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-[#a3a3a3]">Ask anything or write code. Gemini answers first, with honest fallback if a provider is busy.</p>
            </article>
            <article className="ng-reveal ng-card-hover rounded-3xl border border-[#262626] bg-[#141414] p-8 ">
              <FileSearch size={22} className="text-white" aria-hidden="true" />
              <h3 className="mt-5 text-xl font-normal text-white">Your documents, answered</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-[#a3a3a3]">Upload documents and ask questions. Answers cite the exact source lines they came from.</p>
            </article>
            <article className="ng-reveal ng-card-hover rounded-3xl border border-[#262626] bg-[#141414] p-8 sm:col-span-2">
              <Brain size={22} className="text-white" aria-hidden="true" />
              <h3 className="mt-5 text-xl font-normal text-white">Memory that stays</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-[#a3a3a3]">Facts and context are remembered across conversations, and you can correct them anytime.</p>
            </article>
            <article className="ng-reveal ng-card-hover rounded-3xl border border-[#262626] bg-[#141414] p-8 ">
              <ImagePlus size={22} className="text-white" aria-hidden="true" />
              <h3 className="mt-5 text-xl font-normal text-white">Image generation</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-[#a3a3a3]">Describe an image and Nexus generates it inline, ready to download.</p>
            </article>
            <article className="ng-reveal ng-card-hover rounded-3xl border border-[#262626] bg-[#141414] p-8 ">
              <ShieldCheck size={22} className="text-white" aria-hidden="true" />
              <h3 className="mt-5 text-xl font-normal text-white">Privacy in your control</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-[#a3a3a3]">External providers only run when you allow them. Turn them off and routing stays local.</p>
            </article>
          </div>
        </section>

        <section className="pb-24 lg:pb-36">
          <h2 className="ng-reveal text-[36px] font-normal leading-[1.1] tracking-tight text-white sm:text-[48px]">How it works</h2>
          <ol className="mt-12 grid gap-4 md:grid-cols-3">
            {[["Ask once","One prompt can hold many tasks. Nexus splits it into ordered steps."],["Models do the work","Each step runs on the provider that fits it, with fallback if one is busy."],["See the trace","Every answer carries its routing trace — provider, model and timing."]].map(([t,b],i) => (
              <li key={t} className="ng-reveal rounded-3xl border border-[#262626] bg-[#141414] p-8">
                <p className="text-sm text-[#a3a3a3]">0{i+1}</p>
                <h3 className="mt-4 text-xl font-normal text-white">{t}</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-[#a3a3a3]">{b}</p>
              </li>
            ))}
          </ol>
        </section>
      </main>
      <footer className="relative z-10 border-t border-[#262626]">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3 px-5 py-8 text-sm text-[#a3a3a3] sm:px-8">
          <span className="flex items-center gap-2 text-white"><Logo size={20} /> Nexus Gateway</span>
          <span>Chat, code, documents, search and images — one workspace.</span>
          <a className="underline-offset-4 hover:text-white hover:underline" href="/privacy">Privacy Policy</a>
        </div>
      </footer>
    </div>
  );
}
