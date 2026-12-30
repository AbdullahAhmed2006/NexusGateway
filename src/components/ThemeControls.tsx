"use client";

import { useEffect, useState } from "react";
import { Check, Palette, Sparkles, Vibrate } from "lucide-react";
import { ACCENTS, applyPrefs, haptic, hapticsSupported, initTheme } from "../lib/theme";
import type { AccentId, ThemePrefs } from "../lib/theme";

/** Accent colour picker + glow + haptic feedback toggles.
 * `compact` renders just the swatch row (sidebar footer, login header);
 * the full version adds labelled switches (Account → Appearance). */
export function ThemeControls({ compact = false }: { compact?: boolean }) {
  const [prefs, setPrefs] = useState<ThemePrefs | null>(null);
  const [supported, setSupported] = useState(true);

  useEffect(() => {
    setPrefs(initTheme());
    setSupported(hapticsSupported());
  }, []);

  if (!prefs) return null;

  function update(next: ThemePrefs, buzz = true) {
    setPrefs(next);
    applyPrefs(next);
    if (buzz) haptic(10);
  }

  const swatches = (
    <div role="radiogroup" aria-label="Accent colour" className="flex flex-wrap items-center">
      {ACCENTS.map((accent) => {
        const active = prefs.accent === accent.id;
        return (
          /* 44px hit area (WCAG touch target); visual swatch stays small. */
          <button key={accent.id} type="button" role="radio" aria-checked={active}
            aria-label={`${accent.label} accent`}
            title={`${accent.label} accent`}
            onClick={() => update({ ...prefs, accent: accent.id as AccentId })}
            className="group grid size-11 shrink-0 place-items-center rounded-full">
            <span aria-hidden="true"
              className={`grid ${compact ? "size-6" : "size-8"} place-items-center rounded-full transition duration-200 group-hover:scale-110 group-active:scale-95 ${active ? "ring-2 ring-white/80 ring-offset-2 ring-offset-[#13141b]" : "ring-1 ring-white/20"}`}
              style={{ background: `linear-gradient(135deg, ${accent.swatch}, ${accent.swatch}99)`, boxShadow: active ? `0 4px 16px ${accent.swatch}66` : undefined }}>
              {active && <Check size={14} aria-hidden="true" className="text-white drop-shadow" />}
            </span>
          </button>
        );
      })}
    </div>
  );

  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
          <Palette size={14} aria-hidden="true" /> Theme
        </span>
        {swatches}
      </div>
    );
  }

  function Switch({ label, hint, icon: Icon, checked, onChange }: {
    label: string; hint: string; icon: typeof Sparkles; checked: boolean; onChange: (value: boolean) => void;
  }) {
    return (
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-medium text-zinc-100">
            <Icon size={16} aria-hidden="true" className="ng-accent-text" /> {label}
          </p>
          <p className="mt-0.5 text-xs text-zinc-400">{hint}</p>
        </div>
        {/* 44px-tall hit area; visual track stays 28px. */}
        <button type="button" role="switch" aria-checked={checked} aria-label={label}
          onClick={() => onChange(!checked)}
          className="group grid h-11 w-14 shrink-0 place-items-center rounded-full">
          <span aria-hidden="true"
            className={`relative h-7 w-12 rounded-full transition duration-300 group-active:scale-95 ${checked ? "ng-accent-bg" : "bg-zinc-700"}`}>
            <span aria-hidden="true"
              className={`absolute top-1 size-5 rounded-full bg-white shadow transition-all duration-300 ${checked ? "left-6" : "left-1"}`} />
          </span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 flex items-center gap-2 text-sm font-medium text-zinc-100">
          <Palette size={16} aria-hidden="true" className="ng-accent-text" /> Accent colour
        </p>
        {swatches}
        <p className="mt-2 text-xs text-zinc-400">
          Recolours buttons, glows and highlights across the workspace. Saved on this device.
        </p>
      </div>
      <Switch label="Ambient glow" icon={Sparkles} checked={prefs.glow}
        hint="Soft coloured light behind glass panels."
        onChange={(glow) => update({ ...prefs, glow })} />
      <Switch label="Haptic feedback" icon={Vibrate} checked={prefs.haptics}
        hint={supported
          ? "Short vibration on send, confirm and theme change (phone)."
          : "This browser does not support vibration (for example iPhone Safari), so the toggle has no effect here."}
        onChange={(haptics) => update({ ...prefs, haptics }, haptics)} />
    </div>
  );
}
