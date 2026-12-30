/**
 * Nexus Gateway mark: a geometric "N" built from two gateway pillars
 * joined by one diagonal route. White on near-black, with the diagonal
 * carrying the blue-violet-magenta gradient used in the hero artwork.
 * Reads cleanly at 20-32px (header/sidebar) and scales to favicon use
 * (see app/icon.svg, same geometry).
 */
export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      role="presentation"
    >
      <defs>
        <linearGradient id="ng-route" x1="14" y1="14" x2="34" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#3b82f6" />
          <stop offset="0.55" stopColor="#a855f7" />
          <stop offset="1" stopColor="#d946ef" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="46" height="46" rx="12" fill="#0a0a0a" stroke="#262626" strokeWidth="2" />
      {/* Gateway pillars */}
      <path d="M15 35V13" stroke="#ffffff" strokeWidth="5" strokeLinecap="round" />
      <path d="M33 35V13" stroke="#ffffff" strokeWidth="5" strokeLinecap="round" />
      {/* The route through the gateway */}
      <path d="M15 13L33 35" stroke="url(#ng-route)" strokeWidth="5" strokeLinecap="round" />
    </svg>
  );
}
