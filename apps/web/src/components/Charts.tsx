'use client';

import { useState } from 'react';

/** Hand-drawn SVG charts: bars, stacked bars and a donut. Small, no library. */

export type Bar = { t: number; label: string; values: number[] };

/**
 * Bars read by hovering. `caption` names the chart and `names` its series; both also feed a table that only screen
 * readers see, so every value can be read without a mouse.
 */
export function Bars({
  data,
  colors,
  format,
  height = 200,
  caption,
  names = ['Value'],
}: {
  data: Bar[];
  colors: string[];
  format: (n: number) => string;
  height?: number;
  caption: string;
  names?: string[];
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.values.reduce((s, v) => s + v, 0)));
  const W = 600;
  const gap = 3;
  const bw = (W - gap * (data.length - 1)) / data.length;
  const h = hover === null ? null : data[hover];
  return (
    <div className="bars">
      <div className="bars-read" aria-hidden="true">
        {h ? (
          <>
            <span className="muted">{h.label}</span> <b className="num">{format(h.values.reduce((s, v) => s + v, 0))}</b>
          </>
        ) : (
          <span className="muted">Hover a bar for its value</span>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" style={{ height }} aria-hidden="true" onPointerLeave={() => setHover(null)}>
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line key={f} x1="0" x2={W} y1={height - f * (height - 4)} y2={height - f * (height - 4)} stroke="var(--line-2)" />
        ))}
        {data.map((d, i) => {
          let y = height;
          return (
            <g key={d.t} onPointerEnter={() => setHover(i)} opacity={hover === null || hover === i ? 1 : 0.45}>
              <rect x={i * (bw + gap)} y="0" width={bw} height={height} fill="transparent" />
              {d.values.map((v, k) => {
                const bh = (v / max) * (height - 4);
                y -= bh;
                return <rect key={k} x={i * (bw + gap)} y={y} width={bw} height={Math.max(0, bh)} rx={Math.min(3, bw / 3)} fill={colors[k]} />;
              })}
            </g>
          );
        })}
      </svg>
      <div className="bars-axis" aria-hidden="true">
        <span>{data[0]?.label}</span>
        <span>{data.at(-1)?.label}</span>
      </div>
      <table className="sr-only">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Time</th>
            {names.map((n) => (
              <th key={n} scope="col">
                {n}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.t}>
              <th scope="row">{d.label}</th>
              {d.values.map((v, k) => (
                <td key={k}>{format(v)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Donut({ parts, size = 150, center }: { parts: { value: number; color: string; label: string }[]; size?: number; center?: React.ReactNode }) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  const r = 15.9155;
  let off = 25;
  return (
    <div className="donut" style={{ width: size, height: size }}>
      <svg viewBox="0 0 42 42" aria-hidden="true">
        <circle cx="21" cy="21" r={r} fill="none" stroke="var(--surface-3)" strokeWidth="5" />
        {parts.map((p) => {
          const pct = (p.value / total) * 100;
          const el = (
            <circle key={p.label} cx="21" cy="21" r={r} fill="none" stroke={p.color} strokeWidth="5" strokeDasharray={`${pct} ${100 - pct}`} strokeDashoffset={off} />
          );
          off -= pct;
          return el;
        })}
      </svg>
      {center && <div className="donut-mid">{center}</div>}
    </div>
  );
}

export function Legend({ items }: { items: { color: string; label: string; value: string }[] }) {
  return (
    <ul className="legend">
      {items.map((i) => (
        <li key={i.label}>
          <i style={{ background: i.color }} />
          <span>{i.label}</span>
          <b className="num">{i.value}</b>
        </li>
      ))}
    </ul>
  );
}
