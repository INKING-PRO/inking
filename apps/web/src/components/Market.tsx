'use client';

import type { TokenRow } from '@/lib/api';
import { raised } from '@/lib/amount';
import { useWatchlist } from '@/lib/watchlist';
import { CrownMark } from './brand/Crown';
import { Icon } from './Icons';

/** A small price line. Green when the period ended higher, red when lower. */
export function Sparkline({ points, width = 96, height = 30, fill = true }: { points?: number[]; width?: number; height?: number; fill?: boolean }) {
  if (!points || points.length < 2) return <svg width={width} height={height} aria-hidden="true" />;
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const span = hi - lo || hi || 1;
  const xy = points.map((p, i) => [(i / (points.length - 1)) * width, height - 3 - ((p - lo) / span) * (height - 6)] as const);
  const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
  const up = points.at(-1)! >= points[0]!;
  const color = up ? 'var(--up)' : 'var(--down)';
  return (
    <svg className="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {fill && <path d={`${line}L${width} ${height}L0 ${height}Z`} fill={color} opacity="0.09" />}
      <path d={line} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** "+12.4%" in green or "−3.1%" in red. */
export function Change({ value }: { value?: number }) {
  if (value === undefined || !Number.isFinite(value)) return <span className="muted">—</span>;
  const up = value >= 0;
  const abs = Math.abs(value);
  const text = abs >= 1000 ? `${(abs / 1000).toFixed(1)}K` : abs.toFixed(abs >= 100 ? 0 : 2);
  return (
    <span className={`num ${up ? 'up' : 'down'}`}>
      {up ? '+' : '−'}
      {text}%
    </span>
  );
}

export const isDirect = (t: Pick<TokenRow, 'mode'>) => t.mode === 'DIRECT';

export function StatusBadge({ token }: { token: Pick<TokenRow, 'status' | 'mode'> }) {
  if (isDirect(token)) return <span className="badge direct">Direct · Uniswap v4</span>;
  if (token.status === 'BONDING') return <span className="badge curve">On the curve</span>;
  return (
    <span className="badge crowned">
      <CrownMark />
      Crowned
    </span>
  );
}

/** How far toward the crown, or the crowned badge once there. */
export function CrownMeter({ token, wide = false }: { token: TokenRow; wide?: boolean }) {
  if (isDirect(token)) return <span className="direct-tag">Direct</span>;
  if (token.status !== 'BONDING')
    return (
      <span className="crowned-tag">
        <CrownMark />
        Crowned
      </span>
    );
  const part = raised(token);
  return (
    <span className={`crown-meter ${wide ? 'wide' : ''}`}>
      <span className="meter">
        <i style={{ transform: `scaleX(${part})` }} />
      </span>
      <span className="num">{Math.floor(part * 100)}%</span>
    </span>
  );
}

export function Star({ address }: { address: string }) {
  const { has, toggle } = useWatchlist();
  const on = has(address);
  return (
    <button
      type="button"
      className="star"
      aria-pressed={on}
      aria-label={on ? 'Remove from watchlist' : 'Add to watchlist'}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        toggle(address);
      }}
    >
      <Icon name="star" size={16} fill={on ? 'currentColor' : 'none'} />
    </button>
  );
}
