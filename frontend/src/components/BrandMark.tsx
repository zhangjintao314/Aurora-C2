interface BrandMarkProps {
  size?: number;
}

export function BrandMark({ size = 30 }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className="brand-mark-svg"
    >
      <rect x="1" y="1" width="46" height="46" rx="11" fill="#0b1420" stroke="#23384d" strokeWidth="1.5" />
      <path d="M12 35L24 10l12 25" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M17.5 27h13" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" opacity="0.75" />
      <circle cx="37" cy="12" r="2.2" fill="currentColor" />
    </svg>
  );
}
