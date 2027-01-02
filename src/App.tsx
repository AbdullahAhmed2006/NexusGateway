"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Menu, Radio } from "lucide-react";
import { Logo } from "./components/Logo";
import { Notice } from "./components/Notice";
import { Sidebar } from "./components/Sidebar";
import { useWorkspace } from "./hooks/useWorkspace";
import { api, errorMessage } from "./lib/client";
import { INITIAL_ARTIFACTS } from "./lib/data";
import type { KindFilter, Plan, Range, SessionView, SignedIn, View } from "./lib/types";
import { secondaryButton } from "./lib/ui";
import { initTheme } from "./lib/theme";
import { AccountGate } from "./views/AccountGate";
import { AccountView } from "./views/AccountView";
import { AnalyticsView } from "./views/AnalyticsView";
import { ContextMigrationView } from "./views/ContextMigrationView";
import { GalleryView } from "./views/GalleryView";
import { HelpView } from "./views/HelpView";
import { KnowledgeBaseView } from "./views/KnowledgeBaseView";
import { LoginView } from "./views/LoginView";
import { ModelsView } from "./views/ModelsView";
import { PrivacyView } from "./views/PrivacyView";
import { WorkspaceView } from "./views/WorkspaceView";

const authNotices: Record<string, string> = {
  verified: "Email verified. Sign in to open your workspace.",
  "oauth-unavailable": "This sign-in provider is unavailable. Use email or try again later.",
  "oauth-failed": "Provider sign-in could not finish. Start again or use email.",
  "invalid-link": "This link is invalid, expired, or already used. Request a new link.",
};

const titles: Record<View, string> = {
  workspace: "Workspace", "knowledge-base": "Documents", models: "Model registry",
  account: "Account", privacy: "Privacy", help: "Help & examples", analytics: "Settings & usage",
  gallery: "Artifacts gallery", "context-migration": "Context migration",
};

function WorkspaceShell({ account, refresh, clear }: {
  account: SignedIn;
  refresh: () => Promise<void>;
  clear: () => Promise<void>;
}) {
  const [view, setView] = useState<View>("workspace");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const [plan, setPlan] = useState<Plan>("free");
  const [range, setRange] = useState<Range>("24h");
  const [galleryQuery, setGalleryQuery] = useState("");
  const [galleryFilter, setGalleryFilter] = useState<KindFilter>("all");
  const workspace = useWorkspace(refresh);
  const navToggleRef = useRef<HTMLButtonElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const firstView = useRef(true);
  // Honest routing label: Gemini is primary when its keys are configured
  // and the user allowed external providers; otherwise local routing.
  const [routingLabel, setRoutingLabel] = useState("Local routing");

  useEffect(() => { initTheme(); }, []);

  useEffect(() => {
    let cancelled = false;
    api<{
      preference: { allow_remote: boolean };
      pool: { configured: boolean; providers: { id: string; keys: unknown[] }[] };
    }>("/api/routing-preferences")
      .then((settings) => {
        if (cancelled) return;
        const geminiKeys = settings.pool.providers.find((provider) => provider.id === "gemini")?.keys.length ?? 0;
        setRoutingLabel(
          settings.preference.allow_remote && geminiKeys > 0
            ? "Gemini routing"
            : settings.preference.allow_remote && settings.pool.configured
              ? "Provider routing"
              : "Local routing",
        );
      })
      .catch(() => { /* label stays Local routing */ });
    return () => { cancelled = true; };
  }, [view]);

  // Mobile drawer: Escape closes it and focus returns to the toggle, so
  // keyboard users are never stranded in a hidden navigation panel.
  useEffect(() => {
    if (!sidebarOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setSidebarOpen(false);
        navToggleRef.current?.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [sidebarOpen]);

  useEffect(() => {
    if (firstView.current) { firstView.current = false; return; }
    mainRef.current?.focus({ preventScroll: true });
  }, [view]);

  function navigate(next: View) {
    setView(next);
    setSidebarOpen(false);
  }

  function openThread(id: string | null) {
    navigate("workspace");
    void workspace.open(id);
  }

  async function signOut() {
    setSignOutError("");
    try {
      await api("/api/auth/logout", { method: "POST" });
      await clear();
    } catch (cause) {
      setSignOutError(errorMessage(cause));
    }
  }

  // Prototype sample-data views stay unreachable unless explicitly enabled
  // for a labelled demo (NEXT_PUBLIC_NEXUS_SHOW_PROTOTYPES=1); production and
  // evaluation builds never expose them as if they were real features.
  const showPrototypes = process.env.NEXT_PUBLIC_NEXUS_SHOW_PROTOTYPES === "1";
  const prototype = ["analytics", "gallery", "context-migration"].includes(view);
  const effectiveView: View = prototype && !showPrototypes ? "workspace" : view;
  const title = effectiveView === "workspace" ? workspace.thread?.title ?? titles.workspace : titles[effectiveView];

  return (
    <div className="relative flex h-dvh min-h-0 overflow-hidden bg-[#050505] text-white antialiased">
      <a href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-black">
        Skip to main content
      </a>
      <Sidebar account={account} threads={workspace.threads} query={workspace.query} onSearch={workspace.setQuery} currentView={effectiveView}
        activeThread={workspace.thread?.id} open={sidebarOpen} disabled={workspace.busy}
        onClose={() => setSidebarOpen(false)} onNavigate={navigate} onNew={() => openThread(null)}
        onThread={openThread} onSignOut={() => void signOut()} />

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
                <header className="relative z-10 flex h-[72px] shrink-0 items-center gap-3 border-b border-[#262626] px-4 sm:px-8">
          <button ref={navToggleRef} aria-label="Open navigation" aria-expanded={sidebarOpen} aria-controls="nexus-sidebar" className="grid min-h-11 min-w-11 place-items-center rounded-lg border border-zinc-800 text-zinc-200 hover:bg-zinc-800 lg:hidden" onClick={() => setSidebarOpen(true)}><Menu size={18} aria-hidden="true" /></button>
          <h1 className="min-w-0 flex-1 truncate text-[26px] font-normal tracking-tight text-white">{title}</h1>
          <div className="flex shrink-0 items-center gap-2 text-xs text-[#a3a3a3]" role="status" aria-live="polite">
            <Radio size={15} aria-hidden="true" />
            <span>{workspace.busy ? "Streaming" : routingLabel}</span>
          </div>
        </header>
        {signOutError && <div className="px-4 py-2"><Notice tone="error">{signOutError}</Notice></div>}
        {prototype && showPrototypes && <div className="px-4 py-2"><Notice>Prototype view with sample data. Use Workspace and Documents for the live demo.</Notice></div>}

        <main id="main-content" tabIndex={-1} ref={mainRef} className="ng-enter relative z-10 flex min-h-0 min-w-0 flex-1 flex-col outline-none">
        {effectiveView === "workspace" && <WorkspaceView thread={workspace.thread} turns={workspace.turns} partial={workspace.partial}
          loading={workspace.loading} busy={workspace.busy} error={workspace.error}
          failed={workspace.failed} onlineMode={account.mode} onSend={workspace.send} onCancel={workspace.cancel}
          onRetry={workspace.retry} onThreadUpdate={workspace.update} />}
        {effectiveView === "knowledge-base" && <KnowledgeBaseView onNavigate={navigate} />}
        {effectiveView === "privacy" && <PrivacyView onNavigate={navigate} />}
        {effectiveView === "account" && <AccountView account={account} onSessionChange={refresh} onSignedOut={clear} />}
        {effectiveView === "help" && <HelpView />}
        {effectiveView === "models" && <ModelsView />}
        {effectiveView === "analytics" && <AnalyticsView used={142} runs={0} plan={plan} onPlanChange={setPlan} range={range} onRangeChange={setRange} />}
        {effectiveView === "gallery" && <GalleryView artifacts={INITIAL_ARTIFACTS} filter={galleryFilter} onFilterChange={setGalleryFilter}
          query={galleryQuery} onQueryChange={setGalleryQuery} downloads={{}} onDownload={() => navigate("workspace")} onNavigate={navigate} />}
        {effectiveView === "context-migration" && <ContextMigrationView onNavigate={navigate} />}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState<SessionView | null>(null);
  const [openingError, setOpeningError] = useState("");
  const [notice, setNotice] = useState("");
  const [help, setHelp] = useState(false);

  const refresh = useCallback(async () => {
    setSession(await api<SessionView>("/api/auth/session"));
    setOpeningError("");
  }, []);

  async function clear(message = "") {
    window.history.replaceState(null, "", "/");
    setNotice(message);
    await refresh();
  }

  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get("auth");
    if (result) {
      setNotice(authNotices[result] ?? "");
      url.searchParams.delete("auth");
      window.history.replaceState(null, "", url);
    }
    void refresh().catch((cause) => setOpeningError(errorMessage(cause)));
  }, [refresh]);

  if (!session) {
    return <main className="mx-auto max-w-lg space-y-6 px-6 py-16 text-zinc-100">
      <div className="flex items-center gap-3 font-semibold"><Logo size={25} /> Nexus Gateway</div>
      {openingError ? <>
        <Notice tone="error">{openingError}</Notice>
        <button className={secondaryButton} onClick={() => void refresh().catch((cause) => setOpeningError(errorMessage(cause)))}>Try again</button>
      </> : <p role="status" className="text-sm text-zinc-400">Opening Nexus Gateway…</p>}
    </main>;
  }
  if (session.level === "full") return <WorkspaceShell key={session.ownerId} account={session} refresh={refresh} clear={clear} />;
  if (session.level !== "guest") {
    return <AccountGate key={session.level} level={session.level} onChanged={refresh} onSignedOut={async (message) => {
      if (!message) await api("/api/auth/logout", { method: "POST" });
      await clear(message);
    }} />;
  }
  if (help) return <HelpView onBack={() => setHelp(false)} />;
  return <LoginView mode={session.mode} notice={notice} onSignedIn={refresh} onHelp={() => setHelp(true)} />;
}
