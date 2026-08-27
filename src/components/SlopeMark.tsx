/**
 * The Slope mark (spec §22): a charcoal rounded square and one rising purple
 * line. No dollar sign, no arrow, no letterform, no axes — trajectory alone.
 */
export function SlopeMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 128 128" className={className} role="img" aria-label="Slope">
      <rect width="128" height="128" rx="28" fill="#131317" />
      <path
        d="M26 97C51 95 71 79 101 31"
        fill="none"
        stroke="url(#slope-mark-gradient)"
        strokeWidth="11"
        strokeLinecap="round"
      />
      <defs>
        <linearGradient id="slope-mark-gradient" x1="26" y1="97" x2="101" y2="31" gradientUnits="userSpaceOnUse">
          <stop stopColor="#B8B8FF" />
          <stop offset="1" stopColor="#D3D3FF" />
        </linearGradient>
      </defs>
    </svg>
  );
}
