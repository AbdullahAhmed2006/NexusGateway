/** Shared class strings and small formatting helpers. */

export const tone = (pct: number) =>
  pct >= 90
    ? { bar: "bg-red-500", stroke: "#ef4444" }
    : pct >= 70
      ? { bar: "bg-amber-500", stroke: "#f59e0b" }
      : { bar: "bg-indigo-500", stroke: "#6366f1" };

export const fmtTokens = (n: number) =>
  n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(2)}M` : `${Math.round(n / 1000)}k`;

export const inputClass =
  "ng-field h-11 w-full rounded-lg border border-zinc-800 bg-zinc-950/70 px-4 text-sm text-white placeholder:text-zinc-400 " +
  "outline-none transition duration-150 hover:border-zinc-700";

export const fieldClass = "ng-field mt-2 w-full rounded-lg border border-zinc-700/80 bg-zinc-950/65 px-4 py-2 text-sm text-zinc-100 outline-none transition placeholder:text-zinc-400";
export const solidButton = "ng-btn-primary inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-45";
export const secondaryButton = "ng-btn-ghost ng-glass-soft inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm text-zinc-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-45";

/** Layered-glass surface for floating layers only (composer, modals, trace, inspector). */
export const glassPanel = "ng-glass";
/** Four-size type scale: 24 page title / 16 section / 14 body / 12 meta. */
export const pageTitle = "text-2xl font-semibold tracking-tight";
export const sectionTitle = "text-base font-semibold tracking-tight";
