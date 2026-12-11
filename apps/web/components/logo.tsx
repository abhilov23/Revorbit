export function Logo({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M 19.35 15.65 A 8.4 8.4 0 1 1 15.65 4.65"
        stroke="currentColor"
        strokeWidth="1.95"
        strokeLinecap="round"
      />
      <circle cx="18.6" cy="5.4" r="1.55" fill="currentColor" />
      <path
        d="M 9.35 9.35 L 6.7 12 L 9.35 14.65"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M 14.65 9.35 L 17.3 12 L 14.65 14.65"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <line
        x1="11.15"
        y1="14.9"
        x2="12.85"
        y2="9.1"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}
