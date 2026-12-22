'use client';

import Link from 'next/link';
import { useState } from 'react';
import { CrownMark } from '@/components/brand/Crown';
import { CoinArt, hash } from '@/components/CoinArt';
import { Dropdown } from '@/components/Dropdown';
import { Icon } from '@/components/Icons';
import { Change, CrownMeter } from '@/components/Market';
import type { LeaderRow, TokenRow } from '@/lib/api';
import { mcap, short, usd, usdShort } from '@/lib/format';
import { useApi } from '@/lib/live';
import { IS_FORK, LIVE } from '@/lib/net';

type Kind = 'creators' | 'coins' | 'traders';
type Period = 'all' | '7d' | '24h';

/** A wallet's avatar: a soft gradient worked out from the address. */
function Avatar({ address, size = 34 }: { address: string; size?: number }) {
  const h = hash(address.toLowerCase());
  const a = h % 360;
  return <span className="avatar" style={{ width: size, height: size, background: `linear-gradient(135deg, hsl(${a} 70% 62%), hsl(${(a + 60) % 360} 75% 45%))` }} aria-hidden="true" />;
}

/** Wallets open on Ink's explorer. On the local fork (and on sample data) the address exists nowhere else, so no link. */
const EXPLORER = 'https://explorer.inkonchain.com/address/';
const walletHref = (a: string) => (LIVE && !IS_FORK ? `${EXPLORER}${a}` : undefined);

/** A coin's page, or a wallet on the explorer (new tab), or no link at all. */
type Target = { href: string; external?: boolean } | undefined;

type Entry = { key: string; to: Target; who: React.ReactNode; art: React.ReactNode; main: string; mainLabel: string; extra: React.ReactNode[] };

function Go({ to, className, children }: { to: Target; className: string; children: React.ReactNode }) {
  if (!to) return <span className={className}>{children}</span>;
  if (to.external)
    return (
      <a href={to.href} target="_blank" rel="noopener noreferrer" className={className}>
        {children}
      </a>
    );
  return (
    <Link href={to.href} className={className}>
      {children}
    </Link>
  );
}

/** The best coin of a creator or trader, linked to its page. */
const coinLink = (top: LeaderRow['top']) => (top ? <Link href={`/token/${top.address}`}>${top.symbol}</Link> : '—');

function Podium({ top }: { top: Entry[] }) {
  const order = [top[1], top[0], top[2]].filter(Boolean) as Entry[];
  return (
    <div className="podium">
      {order.map((e) => {
        const rank = top.indexOf(e) + 1;
        return (
          <Go key={e.key} to={e.to} className={`pod p${rank}`}>
            {rank === 1 && (
              <span className="pod-crown" aria-hidden="true">
                <CrownMark />
              </span>
            )}
            <span className="pod-art">{e.art}</span>
            <span className="pod-rank num">#{rank}</span>
            <strong>{e.who}</strong>
            <span className="pod-main num">{e.main}</span>
            <small className="muted">{e.mainLabel}</small>
          </Go>
        );
      })}
    </div>
  );
}

export default function LeaderboardPage() {
  const [kind, setKind] = useState<Kind>('creators');
  const [period, setPeriod] = useState<Period>('all');
  const tokens = useApi<TokenRow[]>(kind === 'coins' ? '/tokens?sort=volume&limit=100' : null, 15000);
  const rows = useApi<LeaderRow[]>(kind === 'coins' ? null : `/leaderboard?kind=${kind}&period=${period}`, 15000);

  let entries: Entry[] = [];
  let heads: string[] = [];
  if (kind === 'coins') {
    heads = ['Market cap', '24h', '24h volume', 'Creator fees', 'Stage'];
    entries = [...(tokens || [])]
      .sort((a, b) => Number(BigInt(b.volume) - BigInt(a.volume)))
      .map((t: TokenRow) => ({
        key: t.address,
        to: { href: `/token/${t.address}` },
        who: t.name,
        art: <CoinArt coin={t} size={34} />,
        main: usdShort(t.volume),
        mainLabel: 'volume',
        extra: [mcap(t.priceE18), <Change key="c" value={t.change24h} />, usdShort(t.volume24h), usd(t.creatorEarned), <CrownMeter key="m" token={t} />],
      }));
  } else if (rows) {
    if (kind === 'creators') {
      heads = ['Coins', 'Volume', 'Trades', 'Best coin'];
      entries = rows.map((r) => {
        const href = walletHref(r.address);
        return {
          key: r.address,
          to: href ? { href, external: true } : undefined,
          who: short(r.address),
          art: <Avatar address={r.address} />,
          main: usd(r.earned),
          mainLabel: 'creator fees',
          extra: [String(r.coins), usdShort(r.volume), String(r.trades), coinLink(r.top)],
        };
      });
    } else {
      heads = ['Trades', 'Biggest trade in'];
      entries = rows.map((r) => {
        const href = walletHref(r.address);
        return {
          key: r.address,
          to: href ? { href, external: true } : undefined,
          who: short(r.address),
          art: <Avatar address={r.address} />,
          main: usdShort(r.volume),
          mainLabel: 'traded',
          extra: [String(r.trades), coinLink(r.top)],
        };
      });
    }
  }

  const loading = kind === 'coins' ? tokens === null : rows === null;

  return (
    <div className="page wrap">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <Icon name="leaderboard" size={15} />
            Leaderboard
          </span>
          <h1>Top creators, coins and traders</h1>
          <p>The creators who earned the most creator fees, the coins people trade most, and the busiest traders.</p>
        </div>
      </div>

      <div className="lb-bar">
        <div className="tabs" role="tablist" aria-label="Leaderboard">
          {(
            [
              ['creators', 'Creators'],
              ['coins', 'Coins'],
              ['traders', 'Traders'],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)}>
              {label}
            </button>
          ))}
        </div>
        {kind !== 'coins' && (
          <Dropdown
            label="Period"
            value={period}
            onChange={setPeriod}
            options={[
              { value: 'all', label: 'All time' },
              { value: '7d', label: 'Last 7 days' },
              { value: '24h', label: 'Last 24 hours' },
            ]}
          />
        )}
      </div>

      {loading ? (
        <div className="skeleton" style={{ height: 300 }} />
      ) : (kind === 'coins' ? tokens === false : rows === false) ? (
        <p className="empty">Couldn&apos;t load this right now. Retrying…</p>
      ) : entries.length === 0 ? (
        <p className="empty">Nobody here yet for this period.</p>
      ) : (
        <>
          <Podium top={entries.slice(0, 3)} />
          <section className="panel">
            <div className="tbl-scroll">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Rank</th>
                    <th style={{ textAlign: 'left' }}>{kind === 'coins' ? 'Coin' : kind === 'creators' ? 'Creator' : 'Trader'}</th>
                    <th>{kind === 'creators' ? 'Creator fees' : 'Volume'}</th>
                    {heads.map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {entries.map((e, i) => (
                    <tr key={e.key}>
                      <td className="num">
                        <span className={`rank r${i + 1}`}>{i + 1}</span>
                      </td>
                      <td style={{ textAlign: 'left' }}>
                        <Go to={e.to} className="coin-cell">
                          {e.art}
                          <strong className={kind === 'coins' ? '' : 'num'}>{e.who}</strong>
                        </Go>

                      </td>
                      <td className="num">
                        <b>{e.main}</b>
                      </td>
                      {e.extra.map((x, k) => (
                        <td key={k} className="num">
                          {x}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
