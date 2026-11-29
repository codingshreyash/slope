/**
 * The Slope mark: a charcoal rounded square with a subtle inner hairline,
 * rising purple trajectory, and a summit node representing current value.
 */
export function SlopeMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 128 128" className={className} role="img" aria-label="Slope">
      <rect width="128" height="128" rx="28" fill="#131317" />
      <rect
        x="6"
        y="6"
        width="116"
        height="116"
        rx="22"
        fill="none"
        stroke="#FFFFFF"
        strokeOpacity="0.045"
        strokeWidth="1"
      />
      <path
        d="M26 96C50 94 70 78 96 36"
        fill="none"
        stroke="url(#slope-mark-gradient)"
        strokeWidth="10.5"
        strokeLinecap="round"
      />
      <circle cx="99" cy="32" r="8.5" fill="#8B7CF6" fillOpacity="0.18" />
      <circle cx="99" cy="32" r="5.5" fill="#A79BFF" />
      <defs>
        <linearGradient id="slope-mark-gradient" x1="26" y1="96" x2="96" y2="36" gradientUnits="userSpaceOnUse">
          <stop stopColor="#5B5EF0" />
          <stop offset="1" stopColor="#9C8EFF" />
        </linearGradient>
      </defs>
    </svg>
  );
}
