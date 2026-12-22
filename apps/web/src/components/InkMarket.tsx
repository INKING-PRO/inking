'use client';

import { useEffect, useState } from 'react';
import type { InkPool } from '@/app/api/ink-market/route';
import { CoinArt } from './CoinArt';
import { Icon } from './Icons';
import { BrandLogo } from './Logos';
import { Change } from './Market';

const TABS = [
  { key: 'trending', label: 'Trending' },
  { key: 'new', label: 'New pools' },
  { key: 'top', label: 'Top volume' },
] as const;
type Kind = (typeof TABS)[number]['key'];
/** `marketCap` is null when GeckoTerminal does not know the circulating supply; the FDV stands in, marked as such. */
type Row = InkPool & { marketCap?: number | null };

const money = (n: number | null) => {
  if (n == null) return '—';
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(n < 10 ? 2 : 0)}`;
};
const usdPrice = (n: number | null) => {
  if (n == null) return '—';
  if (n >= 1) return `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  const digits = Math.min(12, Math.max(2, 3 - Math.floor(Math.log10(n))));
  return `$${n.toFixed(digits)}`;
};
const age = (iso: string | null) => {
  if (!iso) return '—';
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 365) return `${Math.floor(s / 86400)}d`;
  return `${Math.floor(s / (86400 * 365))}y`;
};

/** Other coins trading on Ink right now. A complement to INKING's own list, clearly marked, never mixed in. */
export function InkMarket() {
  const [kind, setKind] = useState<Kind>('trending');
  const [rows, setRows] = useState<Row[] | null | false>(null);

  useEffect(() => {
    let on = true;
    setRows(null);
    const load = () =>
      fetch(`/api/ink-market?kind=${kind}`)
        .then((r) => (r.ok ? (r.json() as Promise<Row[]>) : Promise.reject()))
        .then((d) => on && setRows(d))
        .catch(() => on && setRows((old) => old || false));
    load();
    const id = setInterval(load, 60_000);
    return () => {
      on = false;
      clearInterval(id);
    };
  }, [kind]);

  return (
    <section className="ink-market" aria-labelledby="ink-market-title">
      <div className="im-head">
        <div>
          <h2 id="ink-market-title">
            <BrandLogo name="ink" size={22} decorative />
            Trending on Ink
          </h2>
          <p>Other coins trading on Ink right now. They were not launched on INKING and do not trade on our curves.</p>
        </div>
        <div className="tabs" role="tablist" aria-label="Ink market lists">
          {TABS.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={kind === t.key} onClick={() => setKind(t.key)}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {rows === null ? (
        <div className="feed-skel">
          {Array.from({ length: 5 }, (_, k) => (
            <div key={k} className="skeleton" style={{ height: 48 }} />
          ))}
        </div>
      ) : rows === false ? (
        <p className="empty">Ink market data is not available right now.</p>
      ) : (
        <div className="tbl-scroll">
          <table className="tbl im-tbl">
            <thead>
              <tr>
                <th>Coin</th>
                <th>Price</th>
                <th>24h</th>
                <th>24h volume</th>
                <th className="hide-s">Market cap</th>
                <th className="hide-s">Pool age</th>
                <th className="hide-s">Where</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.pool}>
                  <td>
                    <span className="coin-cell">
                      {p.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img className="coin-art round" src={p.image} alt="" width={32} height={32} loading="lazy" referrerPolicy="no-referrer" />
                      ) : (
                        <CoinArt coin={{ address: p.token || p.pool, symbol: p.symbol }} size={32} round />
                      )}
                      <span>
                        <strong>{p.name}</strong>
                        <small className="num">${p.symbol}</small>
                      </span>
                    </span>
                  </td>
                  <td className="num">{usdPrice(p.priceUsd)}</td>
                  <td>
                    <Change value={p.change24h ?? undefined} />
                  </td>
                  <td className="num">{money(p.volume24h)}</td>
                  <td className="num hide-s">
                    {p.marketCap != null ? (
                      money(p.marketCap)
                    ) : p.fdv != null ? (
                      <>
                        {money(p.fdv)} <span className="tag" title="Fully diluted value: price times the whole supply">FDV</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>

                  <td className="num muted hide-s">{age(p.createdAt)}</td>
                  <td className="hide-s">
                    <span className="badge">{p.dex}</span>
                  </td>
                  <td>
                    <a className="im-link" href={p.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${p.symbol} on GeckoTerminal`}>
                      <Icon name="external" size={15} />
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="im-src">Data from GeckoTerminal, refreshed every minute. Not a recommendation.</p>
    </section>
  );
}
