'use client';

import Link from 'next/link';
import { ago, short, tokens, usd } from '@/lib/format';
import { useLive, useNow } from '@/lib/live';
import { CoinArt } from './CoinArt';

/** Trades as they happen, newest on top. Sits beside the coin list on wide screens. */
export function LiveRail() {
  const { trades } = useLive();
  useNow(1000);
  return (
    <aside className="rail" aria-label="Live trades">
      <div className="rail-head">
        <h2>
          <i aria-hidden="true" />
          Live trades
        </h2>
        <span className="muted">Every trade pays 3%</span>
      </div>
      <ul className="rail-list" aria-live="off">
        {trades.slice(0, 16).map((t) => (
          <li key={t.id}>
            <Link href={`/token/${t.token.address}`}>
              <CoinArt coin={t.token} size={32} />
              <span className="rail-what">
                <span>
                  <b className={t.isBuy ? 'up' : 'down'}>{t.isBuy ? 'Buy' : 'Sell'}</b> <strong>{t.token.symbol}</strong>
                  {t.venue === 'V4' && <span className="tag">v4</span>}
                </span>
                <small className="num">
                  {short(t.trader)} · {tokens(t.tokenAmount)}
                </small>
              </span>
              <span className="rail-amt">
                <b className="num">{usd(t.quoteAmount)}</b>
                <small className="num">{ago(t.timestamp)}</small>
              </span>
            </Link>
          </li>
        ))}
        {trades.length === 0 && <li className="empty">Waiting for the first trade.</li>}
      </ul>
    </aside>
  );
}
