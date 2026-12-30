"use client";

/** Skeleton placeholder rows for loading states. Pulse is disabled under
 * prefers-reduced-motion by the global rule in globals.css. */
export function SkeletonRows({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="space-y-4">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden="true" className="animate-pulse space-y-2 rounded-2xl border border-white/[0.06] bg-white/[0.03] p-4">
          <div className="h-4 w-1/3 rounded bg-white/[0.08]" />
          <div className="h-3 w-full rounded bg-white/[0.06]" />
          <div className="h-3 w-2/3 rounded bg-white/[0.06]" />
        </div>
      ))}
    </div>
  );
}
