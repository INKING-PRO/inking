import { useId } from 'react';

/**
 * Guilloché: the woven line-work on banknotes. One wavy ring, r(θ) = R + a·sin(nθ), copied several times
 * with a small turn between copies, so the lines braid into a band. All of it is drawn by code.
 */
export type Ring = { r: number; amp: number; lobes: number; copies: number; width?: number; opacity?: number };

export function ringPath(r: number, amp: number, lobes: number, perLobe = 10): string {
  const steps = Math.max(72, lobes * perLobe);
  let d = '';
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const rad = r + amp * Math.sin(lobes * a);
    d += `${i ? 'L' : 'M'}${(rad * Math.cos(a)).toFixed(2)} ${(rad * Math.sin(a)).toFixed(2)}`;
  }
  return `${d}Z`;
}

/** One braided band as its own <svg>, so CSS can turn it slowly without repainting anything else. */
export function Band({ ring, box, className }: { ring: Ring; box: number; className?: string }) {
  const id = useId();
  const half = box / 2;
  const turn = 360 / (ring.lobes * ring.copies);
  return (
    <svg className={className} viewBox={`${-half} ${-half} ${box} ${box}`} aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth={ring.width ?? 0.6} opacity={ring.opacity ?? 1}>
        <path id={id} d={ringPath(ring.r, ring.amp, ring.lobes)} />
        {Array.from({ length: ring.copies - 1 }, (_, k) => (
          <use key={k} href={`#${id}`} transform={`rotate(${((k + 1) * turn).toFixed(3)})`} />
        ))}
      </g>
    </svg>
  );
}

/** A full rosette: stacked bands. Bands marked in `spin` turn slowly, in alternating directions. */
export function Rosette({ rings, box, className, spin = [] }: { rings: Ring[]; box: number; className?: string; spin?: number[] }) {
  return (
    <div className={`rosette ${className ?? ''}`} aria-hidden="true">
      {rings.map((ring, i) => {
        const s = spin.indexOf(i);
        return <Band key={i} ring={ring} box={box} className={s < 0 ? 'band' : `band spin ${s % 2 ? 'rev' : ''}`} />;
      })}
    </div>
  );
}
