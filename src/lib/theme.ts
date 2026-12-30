/** Accent theme, glow and haptic preferences.
 *
 * Preferences live in localStorage and are applied as data attributes on
 * <html>; globals.css maps each accent to CSS variables, so changing the
 * accent recolours primary buttons, glows, glass borders, focus rings and
 * active states without a re-render of the whole tree. Dark base stays:
 * a light theme still needs a full token migration (see PR #38 notes). */

export const ACCENTS = [
  { id: "indigo", label: "Indigo", swatch: "#6366f1" },
  { id: "violet", label: "Violet", swatch: "#8b5cf6" },
  { id: "emerald", label: "Emerald", swatch: "#10b981" },
  { id: "amber", label: "Amber", swatch: "#f59e0b" },
  { id: "rose", label: "Rose", swatch: "#f43f5e" },
  { id: "cyan", label: "Cyan", swatch: "#06b6d4" },
] as const;

export type AccentId = (typeof ACCENTS)[number]["id"];

export type ThemePrefs = { accent: AccentId; glow: boolean; haptics: boolean };

const KEY = "nexus-theme-prefs";
export const DEFAULT_PREFS: ThemePrefs = { accent: "indigo", glow: true, haptics: true };

export function loadPrefs(): ThemePrefs {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<ThemePrefs>;
    return {
      accent: ACCENTS.some((a) => a.id === parsed.accent) ? (parsed.accent as AccentId) : DEFAULT_PREFS.accent,
      glow: parsed.glow !== false,
      haptics: parsed.haptics !== false,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function applyPrefs(prefs: ThemePrefs) {
  const root = document.documentElement;
  root.dataset.accent = prefs.accent;
  root.dataset.glow = prefs.glow ? "on" : "off";
  try {
    window.localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* private mode: theme still applies for this session */
  }
}

/** Apply saved prefs once on mount (login, workspace shell). */
export function initTheme(): ThemePrefs {
  const prefs = loadPrefs();
  applyPrefs(prefs);
  return prefs;
}

export function hapticsSupported(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.vibrate === "function";
}

/** Short vibration on key actions, only when the user left haptics on.
 * No-ops on desktop and on iOS Safari, which has no Vibration API. */
export function haptic(pattern: number | number[] = 12) {
  try {
    if (!hapticsSupported()) return;
    if (!loadPrefs().haptics) return;
    navigator.vibrate(pattern);
  } catch {
    /* unsupported device: stay silent */
  }
}
