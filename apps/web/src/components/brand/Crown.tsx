/** The INKING crown: five points with pearls, engraved with fine hatching. Takes its colour from `color`. */
export function Crown({ className, hatch = true }: { className?: string; hatch?: boolean }) {
  return (
    <svg className={className} viewBox="0 0 64 50" aria-hidden="true" focusable="false">
      <defs>
        <clipPath id="crown-body">
          <path d="M9 35 5.5 13.5 19 25 32 7.5 45 25 58.5 13.5 55 35Z" />
        </clipPath>
      </defs>
      <path d="M9 35 5.5 13.5 19 25 32 7.5 45 25 58.5 13.5 55 35Z" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" />
      {hatch && (
        <g clipPath="url(#crown-body)" stroke="currentColor" strokeWidth="0.7" opacity="0.55">
          {Array.from({ length: 22 }, (_, i) => (
            <path key={i} d={`M${-20 + i * 4} 40 ${10 + i * 4} 4`} />
          ))}
        </g>
      )}
      <rect x="8" y="38" width="48" height="8" rx="2" fill="currentColor" />
      <circle cx="5.5" cy="10.5" r="3" fill="currentColor" />
      <circle cx="32" cy="4.5" r="3.4" fill="currentColor" />
      <circle cx="58.5" cy="10.5" r="3" fill="currentColor" />
      <circle cx="19" cy="23" r="2" fill="currentColor" />
      <circle cx="45" cy="23" r="2" fill="currentColor" />
    </svg>
  );
}

/** A flat, solid crown for very small sizes (header mark, pills). */
export function CrownMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 50" aria-hidden="true" focusable="false">
      <path d="M9 35 5.5 13.5 19 25 32 7.5 45 25 58.5 13.5 55 35Z" fill="currentColor" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" />
      <rect x="8" y="39" width="48" height="7.5" rx="2" fill="currentColor" />
      <circle cx="5.5" cy="10.5" r="3.2" fill="currentColor" />
      <circle cx="32" cy="4.5" r="3.6" fill="currentColor" />
      <circle cx="58.5" cy="10.5" r="3.2" fill="currentColor" />
    </svg>
  );
}
