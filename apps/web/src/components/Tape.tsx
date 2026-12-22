'use client';

import Link from 'next/link';
import { useLive } from '@/lib/live';
import { usd } from '@/lib/format';
import { SAMPLE } from '@/lib/net';
import { CoinArt } from './CoinArt';

/** A running strip of the latest trades under the header. Pauses on hover; still for reduced motion. */
export function Tape() {
  const { trades, tokens } = useLive();
  const items = trades.slice(0, 18);
  // Blank while loading (no jump when trades arrive); once loaded with nothing yet, say so instead of an empty strip.
  if (items.length === 0) {
    if (tokens === null) return <div className="tape" aria-hidden="true" />;
    return (
      <div className="tape">
        <span className="tape-tag">
          <i aria-hidden="true" />
          Live
        </span>
        <span className="tape-empty">No trades yet. The first launch shows up here.</span>
      </div>
    );
  }
  const row = (dup: boolean) => (
    <div className="tape-row" aria-hidden={dup || undefined}>
      {items.map((t) => (
        <Link key={`${dup ? 'b' : 'a'}${t.id}`} href={`/token/${t.token.address}`} className="tape-item" tabIndex={dup ? -1 : undefined}>
          <CoinArt coin={t.token} size={18} round />
          <span className={t.isBuy ? 'up' : 'down'}>{t.isBuy ? 'Buy' : 'Sell'}</span>
          <strong>{t.token.symbol}</strong>
          <span className="num">{usd(t.quoteAmount)}</span>
        </Link>
      ))}
    </div>
  );
  return (
    <div className="tape" aria-label={SAMPLE ? 'Latest trades (sample)' : 'Latest trades'}>
      <span className="tape-tag">
        <i aria-hidden="true" />
        Live
      </span>
      <div className="tape-track">
        <div className="tape-move">
          {row(false)}
          {row(true)}
        </div>
      </div>
    </div>
  );
}
