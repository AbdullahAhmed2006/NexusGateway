"use client";

import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { haptic } from "../lib/theme";

/** Press-and-hold to confirm a destructive action. Keyboard users hold
 * Enter or Space the same way; releasing early cancels. Progress fill is
 * state-driven, so reduced-motion users still see it without animation. */
export function HoldButton({ label, holdMs = 900, disabled, onConfirm }: {
  label: string;
  holdMs?: number;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const [progress, setProgress] = useState(0);
  const [done, setDone] = useState(false);
  const raf = useRef<number | null>(null);
  const start = useRef(0);

  function stop() {
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = null;
    if (!done) setProgress(0);
  }
  function begin() {
    if (disabled || done || raf.current) return;
    start.current = performance.now();
    const tick = (now: number) => {
      const pct = Math.min(1, (now - start.current) / holdMs);
      setProgress(pct);
      if (pct >= 1) {
        raf.current = null;
        setDone(true);
        haptic([18, 40, 18]);
        onConfirm();
        return;
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }
  useEffect(() => () => { if (raf.current) cancelAnimationFrame(raf.current); }, []);

  return (
    <button type="button" disabled={disabled || done}
      aria-label={`${label}. Press and hold to confirm.`}
      className="relative inline-flex select-none items-center gap-2 overflow-hidden rounded-lg bg-rose-500/90 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-300 disabled:cursor-not-allowed disabled:opacity-60"
      onPointerDown={begin} onPointerUp={stop} onPointerLeave={stop}
      onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && !e.repeat) { e.preventDefault(); begin(); } }}
      onKeyUp={(e) => { if (e.key === "Enter" || e.key === " ") stop(); }}
      onClick={(e) => e.preventDefault()}>
      <span aria-hidden="true" className="absolute inset-y-0 left-0 bg-rose-700/70" style={{ width: `${progress * 100}%` }} />
      <span className="relative inline-flex items-center gap-2">
        {done ? <><Check size={16} aria-hidden="true" /> Confirmed</> : label}
      </span>
    </button>
  );
}
