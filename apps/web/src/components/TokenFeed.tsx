'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, type TokenQuery, type TokenRow } from '@/lib/api';
import { ago, mcap, short, usd, usdShort } from '@/lib/format';
import { COINS_ERROR, useTokenList } from '@/lib/live';
import { useWatchlist } from '@/lib/watchlist';
import { CoinArt } from './CoinArt';
import { Icon, type IconName } from './Icons';
import { Change, CrownMeter, Sparkline, Star, StatusBadge } from './Market';

/** Each tab is its own list on the server, so it reaches every coin, not just the newest. */
const TABS: { key: string; label: string; icon: IconName; query: Omit<TokenQuery, 'limit' | 'offset' | 'q'> | null }[] = [
  { key: 'all', label: 'All coins', icon: 'grid', query: { sort: 'mcap' } },
  { key: 'new', label: 'New', icon: 'sparkle', query: { sort: 'new' } },
  { key: 'trending', label: 'Trending', icon: 'fire', query: { sort: 'volume' } },
  { key: 'near', label: 'Near the crown', icon: 'rising', query: { mode: 'CURVE', status: 'BONDING', sort: 'progress' } },
  { key: 'crowned', label: 'Crowned', icon: 'crown', query: { mode: 'CURVE', status: 'MIGRATED', sort: 'volume' } },
  { key: 'direct', label: 'Direct', icon: 'bolt', query: { mode: 'DIRECT', sort: 'volume' } },
  { key: 'watch', label: 'Watchlist', icon: 'star', query: null },
];

const PAGE = 20;

/** Starred coins, one request each: they can be older than any list page. */
function useWatchRows(addresses: string[], on: boolean) {
  const key = on ? addresses.join(',') : null;
  const [state, setState] = useState<{ key: string; rows: TokenRow[]; error: boolean } | null>(null);
  useEffect(() => {
    if (key === null) return;
    let live = true;
    const load = () =>
      Promise.allSettled(key ? key.split(',').map((a) => api<{ token: TokenRow }>(`/tokens/${a}`)) : []).then((all) => {
        if (!live) return;
        const rows = all.flatMap((r) => (r.status === 'fulfilled' ? [r.value.token] : []));
        // A starred coin the server does not know is just skipped; any other failure is an error.
        const error = all.some((r) => r.status === 'rejected' && (r.reason as Error)?.message !== 'not found');
        setState((old) => (error && old?.key === key && rows.length < old.rows.length ? { ...old, error } : { key, rows, error }));
      });
    load();
    const id = setInterval(load, 15_000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [key]);
  const mine = state && state.key === key ? state : null;
  return { rows: mine?.rows ?? null, error: !!mine?.error };
}

function Row({ t }: { t: TokenRow }) {
  const router = useRouter();
  return (
    <tr onClick={() => router.push(`/token/${t.address}`)}>
      <td>
        <span className="coin-cell">
          <Star address={t.address} />
          <CoinArt coin={t} size={36} />
          <span>
            <Link href={`/token/${t.address}`} onClick={(e) => e.stopPropagation()}>
              <strong>{t.name}</strong>
            </Link>
            <small className="num">
              ${t.symbol} · by {short(t.creator)}
            </small>
          </span>
        </span>
      </td>
      <td className="num muted">{ago(t.createdAt)}</td>
      <td className="num">
        <b>{mcap(t.priceE18)}</b>
      </td>
      <td>
        <Change value={t.change24h} />
      </td>
      <td className="num">{usdShort(t.volume24h)}</td>
      <td className="num c-earned">{usd(t.creatorEarned)}</td>
      <td className="c-crown">
        <CrownMeter token={t} />
      </td>
      <td className="c-chart">
        <Sparkline points={t.spark} width={92} height={28} />
      </td>
    </tr>
  );
}

/** A coin card. The name link stretches over the whole card; the star sits above it, so no button is inside a link. */
function Card({ t }: { t: TokenRow }) {
  return (
    <div className="coin-card has-stretch">
      <div className="cc-top">
        <CoinArt coin={t} size={52} />
        <div className="cc-name">
          <Link href={`/token/${t.address}`} className="stretch">
            <strong>{t.name}</strong>
          </Link>
          <span className="num muted">${t.symbol}</span>
          <StatusBadge token={t} />
        </div>
        <Star address={t.address} />
      </div>
      {t.description && <p className="cc-about">{t.description}</p>}
      <div className="cc-mid">
        <div>
          <span className="muted">Market cap</span>
          <strong className="num">{mcap(t.priceE18)}</strong>
          <Change value={t.change24h} />
        </div>
        <Sparkline points={t.spark} width={100} height={36} />
      </div>
      <CrownMeter token={t} wide />
      <div className="cc-foot">
        <span>
          <Icon name="clock" size={13} /> {ago(t.createdAt)}
        </span>
        <span>
          Vol <b className="num">{usdShort(t.volume24h)}</b>
        </span>
        <span>
          Creator fees <b className="num">{usdShort(t.creatorEarned)}</b>
        </span>
      </div>
    </div>
  );
}

/** Every coin: tabs, search, list or cards, more on request. Sorting, filters and search run on the server. */
export function TokenFeed() {
  const { list: starred } = useWatchlist();
  const [tab, setTab] = useState('trending');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [view, setView] = useState<'list' | 'grid'>('list');

  // Ask the server once typing pauses.
  useEffect(() => {
    const id = setTimeout(() => setSearch(q.trim()), 300);
    return () => clearTimeout(id);
  }, [q]);

  const t = TABS.find((x) => x.key === tab)!;
  const watching = tab === 'watch';
  const list = useTokenList(t.query ? { ...t.query, q: search || undefined } : null, PAGE);
  const watch = useWatchRows(starred, watching);

  const s = search.toLowerCase();
  const rows = watching
    ? (watch.rows?.filter((r) => !s || r.name.toLowerCase().includes(s) || r.symbol.toLowerCase().includes(s) || r.address.toLowerCase() === s) ?? null)
    : list.rows;
  const error = watching ? watch.error : list.error;

  return (
    <section className="feed" id="coins">
      <div className="feed-bar">
        <div className="tabs" role="tablist" aria-label="Coin lists">
          {TABS.map((x) => (
            <button key={x.key} type="button" role="tab" aria-selected={tab === x.key} onClick={() => setTab(x.key)}>
              <Icon name={x.icon} size={15} />
              {x.label}
              {x.key === 'watch' && starred.length > 0 && <span className="count num">{starred.length}</span>}
            </button>
          ))}
        </div>
        <div className="feed-tools">
          <label className="feed-search">
            <Icon name="search" size={15} />
            <input value={q} placeholder="Search coins" aria-label="Search coins" onChange={(e) => setQ(e.target.value)} />
          </label>
          <div className="seg" role="group" aria-label="View">
            <button type="button" aria-pressed={view === 'list'} aria-label="List" onClick={() => setView('list')}>
              <Icon name="list" size={15} />
            </button>
            <button type="button" aria-pressed={view === 'grid'} aria-label="Cards" onClick={() => setView('grid')}>
              <Icon name="grid" size={15} />
            </button>
          </div>
        </div>
      </div>

      {rows === null && !error ? (
        <div className="feed-skel">
          {Array.from({ length: 6 }, (_, k) => (
            <div key={k} className="skeleton" style={{ height: 52 }} />
          ))}
        </div>
      ) : !rows || rows.length === 0 ? (
        error ? (
          <p className="empty" role="status">
            {COINS_ERROR}
          </p>
        ) : (
          <p className="empty">
            {watching ? 'Your watchlist is empty. Tap the star next to a coin to keep it here.' : s ? `No coin matches “${search}”.` : 'No coins here yet. '}
            {!watching && !s && <Link href="/launch">Launch the first one</Link>}
          </p>
        )
      ) : (
        <>
          {error && (
            <p className="feed-note" role="status">
              {COINS_ERROR}
            </p>
          )}
          {view === 'list' ? (
            <div className="tbl-scroll">
              <table className="tbl feed-tbl">
                <thead>
                  <tr>
                    <th>Coin</th>
                    <th>Age</th>
                    <th>Market cap</th>
                    <th>24h</th>
                    <th>24h vol</th>
                    <th className="c-earned">Creator fees</th>
                    <th className="c-crown">Stage</th>
                    <th className="c-chart">24h chart</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <Row key={r.address} t={r} />
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="coin-grid">
              {rows.map((r) => (
                <Card key={r.address} t={r} />
              ))}
            </div>
          )}
        </>
      )}

      {!watching && rows && rows.length > 0 && list.more && (
        <div className="pager">
          <span className="muted num">{rows.length} shown</span>
          <button type="button" className="btn sm" disabled={list.loadingMore} onClick={list.loadMore}>
            {list.loadingMore ? 'Loading…' : 'Load more'}
            {!list.loadingMore && <Icon name="arrow" size={14} />}
          </button>
        </div>
      )}
    </section>
  );
}
