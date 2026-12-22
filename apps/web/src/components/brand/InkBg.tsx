'use client';

import { useEffect, useId, useRef } from 'react';

/**
 * Ink in water: purple, magenta and blue ink clouds that drift and slowly change shape behind the banner.
 * Used by the home banner and by every purple card, so they all share one look.
 * One turbulence filter over all the clouds, with its noise animated, exactly as in the chosen banner (option A).
 * The motion stops while the banner is off screen and for people who ask for less motion.
 */
export function InkBg() {
  const root = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const fid = `ink-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  useEffect(() => {
    const el = root.current;
    const pic = svg.current;
    if (!el || !pic) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    let seen = true;
    const apply = () => {
      const run = seen && !still.matches;
      el.toggleAttribute('data-paused', !run);
      if (run) pic.unpauseAnimations();
      else pic.pauseAnimations();
    };
    const io = new IntersectionObserver(([e]) => {
      seen = !!e?.isIntersecting;
      apply();
    });
    io.observe(el);
    still.addEventListener('change', apply);
    apply();
    return () => {
      io.disconnect();
      still.removeEventListener('change', apply);
    };
  }, []);

  return (
    <div className="ink-bg" ref={root} aria-hidden="true">
      <svg ref={svg} viewBox="0 0 1400 600" preserveAspectRatio="xMidYMid slice">
        <defs>
          <filter id={fid} x="-20%" y="-20%" width="140%" height="140%">
            <feTurbulence type="fractalNoise" baseFrequency="0.006" numOctaves="3" seed="7">
              <animate attributeName="baseFrequency" values="0.006;0.009;0.006" dur="24s" repeatCount="indefinite" />
            </feTurbulence>
            <feDisplacementMap in="SourceGraphic" scale="140" />
            <feGaussianBlur stdDeviation="10" />
          </filter>
        </defs>
        <g filter={`url(#${fid})`}>
          <g className="ink-drift d1">
            <ellipse cx="900" cy="250" rx="330" ry="210" fill="#6e3ff0" />
          </g>
          <g className="ink-drift d2">
            <ellipse cx="1150" cy="420" rx="260" ry="180" fill="#b04bd8" opacity="0.75" />
          </g>
          <g className="ink-drift d3">
            <ellipse cx="700" cy="470" rx="240" ry="150" fill="#3c5bff" opacity="0.6" />
          </g>
          <g className="ink-drift d1">
            <ellipse cx="1050" cy="150" rx="170" ry="120" fill="#c9b6ff" opacity="0.55" />
          </g>
        </g>
      </svg>
    </div>
  );
}
