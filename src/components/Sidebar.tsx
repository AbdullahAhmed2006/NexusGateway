"use client";

import { useEffect, useRef } from "react";

import { ChevronDown, CircleHelp, Files, GitBranch, LayoutGrid, LogOut, MessageSquare, Pin, Plus, Search, ShieldCheck, UserRound, X } from "lucide-react";
import type { SignedIn, Thread, View } from "../lib/types";
import { fieldClass, solidButton } from "../lib/ui";
import { Logo } from "./Logo";
import { ThemeControls } from "./ThemeControls";
import { haptic } from "../lib/theme";
import { onboardingSteps, showOnboarding } from "../lib/onboarding";

const navigation = [
  { id: "workspace", label: "Workspace", icon: MessageSquare },
  { id: "knowledge-base", label: "Documents", icon: Files },
  { id: "models", label: "Model registry", icon: GitBranch },
  { id: "privacy", label: "Privacy", icon: ShieldCheck },
  { id: "account", label: "Account", icon: UserRound },
  { id: "help", label: "Help & examples", icon: CircleHelp },
] as const;
const prototypes = [
  { id: "analytics", label: "Settings & usage" },
  { id: "gallery", label: "Artifacts gallery" },
  { id: "context-migration", label: "Context migration" },
] as const;

type Props = {
  account: SignedIn;
  threads: Thread[];
  query: string;
  onSearch: (query: string) => void;
  currentView: View;
  activeThread?: string;
  open: boolean;
  disabled: boolean;
  onClose: () => void;
  onNavigate: (view: View) => void;
  onThread: (id: string) => void;
  onNew: () => void;
  onSignOut: () => void;
};

function timeLabel(time: string) {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(new Date(time));
}

export function Sidebar({ account, currentView, threads, query, onSearch, activeThread, open, disabled, onClose, onNavigate, onThread, onNew, onSignOut }: Props) {
  const closeRef = useRef<HTMLButtonElement>(null);
  // When the mobile drawer opens, move focus into it (its close button);
  // on desktop the sidebar is always visible, so leave focus alone.
  useEffect(() => {
    if (open && window.matchMedia("(max-width: 1023px)").matches) closeRef.current?.focus();
  }, [open]);
  return (
    <>
      {open && <button className="absolute inset-0 z-30 bg-black/65 lg:hidden" onClick={onClose} aria-label="Close navigation overlay" />}
      <aside id="nexus-sidebar" aria-label="Nexus navigation" className={`absolute inset-y-0 left-0 z-40 border-r border-[#262626] bg-[#0a0a0a] w-[min(18rem,calc(100vw-2rem))] flex-col border-y-0 border-l-0 lg:static lg:flex lg:w-[16.25rem] lg:shrink-0 ${open ? "flex" : "hidden"}`}>
        <div className="flex h-[72px] shrink-0 items-center gap-3 border-b border-[#262626] px-4">
          <Logo size={28} />
          <span className="flex-1 text-[17px] font-medium tracking-tight text-white">Nexus Gateway</span>
          <button ref={closeRef} aria-label="Close navigation" onClick={onClose} className="grid min-h-11 min-w-11 place-items-center rounded-lg text-zinc-400 hover:bg-zinc-800 lg:hidden"><X size={19} aria-hidden="true" /></button>
        </div>
        <div className="shrink-0 space-y-4 px-4 pt-4">
          <button className={`${solidButton} w-full justify-center`} disabled={disabled} onClick={onNew}><Plus size={17} aria-hidden="true" /> New conversation</button>
          <nav aria-label="Workspace pages" className="space-y-0.5">
            {navigation.map(({ id, label, icon: Icon }) => <button key={id} onClick={() => { haptic(8); onNavigate(id); }}
              aria-current={id === currentView ? "page" : undefined}
              className={`ng-nav-item flex min-h-11 w-full items-center gap-2 rounded-[14px] px-4 py-2 text-left text-sm ${
                id === currentView ? "ng-nav-active font-medium" : "text-[#a3a3a3] hover:bg-white/[0.04] hover:text-white"
              }`}><Icon size={16} aria-hidden="true" /> {label}</button>)}
          </nav>
        </div>
        <div className="mt-4 flex min-h-0 flex-1 flex-col border-t border-white/[0.07] px-4 pt-4">
          <h2 className="px-1 text-xs font-medium text-zinc-400">Conversations</h2>
          <label className="relative mt-1 block shrink-0">
            <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-4 text-zinc-400" />
            <span className="sr-only">Search conversations</span>
            <input className={`${fieldClass} !py-2 pl-8`} type="search" maxLength={100} placeholder="Search conversations" value={query} onChange={(event) => onSearch(event.target.value)} />
          </label>
          <ul className="mt-2 min-h-0 flex-1 overflow-y-auto pb-2">
            {threads.map((thread) => <li key={thread.id}>
              <button disabled={disabled} onClick={() => onThread(thread.id)} aria-current={thread.id === activeThread && currentView === "workspace" ? "true" : undefined}
                className={`flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left text-sm disabled:opacity-60 ${thread.id === activeThread && currentView === "workspace" ? "bg-white/[0.08] text-zinc-100" : "text-zinc-300 hover:bg-white/[0.05]"}`}>
                {thread.pinned && <Pin size={13} aria-hidden="true" className="mt-0.5 shrink-0 text-indigo-300" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{thread.title}</span>
                  <span className="mt-0.5 block text-xs text-zinc-400">{timeLabel(thread.updated_at)}</span>
                </span>
              </button>
            </li>)}
            {!threads.length && (showOnboarding(threads.length, query) ? (
              <li className="space-y-2 px-2 py-2 text-xs text-zinc-400">
                <p className="font-medium text-zinc-200">Welcome to Nexus Gateway</p>
                <p>No conversations yet. Get started:</p>
                <ol className="list-decimal space-y-1 pl-4">
                  {onboardingSteps.map((step) => <li key={step.title}><span className="text-zinc-200">{step.title}.</span> {step.body}</li>)}
                </ol>
              </li>
            ) : <li className="px-2 py-2 text-xs text-zinc-400">No matching conversations</li>)}
          </ul>
        </div>
        <div className="shrink-0 border-t border-white/[0.07]">
          {account.mode === "local" && process.env.NEXT_PUBLIC_NEXUS_SHOW_PROTOTYPES === "1" && <details className="px-4 py-2">
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md px-2 py-1.5 text-xs text-zinc-400 hover:bg-white/[0.05]">
              <LayoutGrid size={14} /> Prototype views <ChevronDown size={14} className="ml-auto" />
            </summary>
            {prototypes.map((page) => <button key={page.id} onClick={() => onNavigate(page.id)} className="block w-full rounded-lg px-4 py-2 text-left text-xs text-zinc-300 hover:bg-white/[0.05]">{page.label}</button>)}
          </details>}
          <div className="border-t border-white/[0.07] px-4 py-3">
            <ThemeControls compact />
          </div>
          <div className="flex items-center gap-2 border-t border-white/[0.07] px-4 py-4">
            <button aria-label="Manage your account" onClick={() => onNavigate("account")} className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1 text-left hover:bg-white/[0.05]">
              <span className="ng-accent-bg flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full text-xs font-semibold">
                {account.profile.has_avatar ? <img src={`/api/user/avatar?v=${encodeURIComponent(account.profile.updated_at)}`} alt="" className="size-full object-cover" /> : account.profile.name[0]?.toUpperCase()}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{account.profile.name}</span>
                <span className="mt-0.5 block truncate text-xs text-zinc-400">{account.email}</span>
              </span>
            </button>
            <button title="Sign out" aria-label="Sign out" onClick={onSignOut} className="grid min-h-11 min-w-11 place-items-center rounded-lg text-zinc-400 hover:bg-white/[0.05] hover:text-white"><LogOut size={17} aria-hidden="true" /></button>
          </div>
        </div>
      </aside>
    </>
  );
}
