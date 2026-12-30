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
  "h-11 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-4 text-sm text-white placeholder:text-zinc-400 " +
  "outline-none transition duration-150 hover:border-zinc-700 " +
  "focus:border-indigo-500 focus:ring-[3px] focus:ring-indigo-500/25";

export const fieldClass = "mt-2 w-full rounded-lg border border-zinc-700/80 bg-zinc-950/65 px-4 py-2 text-sm text-zinc-100 outline-none transition placeholder:text-zinc-400 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/25";
export const solidButton = "inline-flex items-center gap-2 rounded-lg bg-indigo-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-400 hover:text-zinc-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-300 disabled:cursor-not-allowed disabled:opacity-45";
export const secondaryButton = "inline-flex items-center gap-2 rounded-lg border border-zinc-700/80 bg-white/[0.04] backdrop-blur-md px-4 py-2 text-sm text-zinc-200 transition hover:border-zinc-500 hover:bg-zinc-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-300 disabled:cursor-not-allowed disabled:opacity-45";

/** Layered-glass surface for floating layers only (composer, modals, trace, inspector). */
export const glassPanel =
  "border border-white/[0.08] bg-white/[0.04] shadow-xl shadow-black/25 backdrop-blur-xl";
/** Four-size type scale: 24 page title / 16 section / 14 body / 12 meta. */
export const pageTitle = "text-2xl font-semibold tracking-tight";
export const sectionTitle = "text-base font-semibold tracking-tight";
