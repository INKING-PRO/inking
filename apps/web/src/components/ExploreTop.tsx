'use client';

import Link from 'next/link';
import { raised, thresholdOf } from '@/lib/amount';
import type { TokenRow } from '@/lib/api';
import { ago, mcap, usd, usdShort } from '@/lib/format';
import { COINS_ERROR, useLive, useTokenList } from '@/lib/live';
import { CrownMark } from './brand/Crown';
import { InkBg } from './brand/InkBg';
import { CoinArt } from './CoinArt';
import { Change, CrownMeter, Sparkline, Star } from './Market';

/** Protocol totals in one strip, each with a coloured key like a chart legend. */
export function StatStrip() {
  const { stats } = useLive();
  const items = [
    { label: '24h volume', value: usdShort(stats?.volume24h), key: 'var(--text)' },
    { label: 'Coins launched', value: stats ? String(stats.tokens) : '—', key: 'var(--text-3)' },
    { label: 'Earned by creators', value: usdShort(stats?.creatorEarned), key: 'var(--royal)' },
    { label: 'Earned by stakers', value: usdShort(stats?.stakerRewards), key: 'var(--up)' },
    { label: 'Reserve interest', value: usdShort(stats?.yieldHarvested), key: 'var(--lavender)' },
    { label: 'Crowned', value: stats?.crowned === undefined ? '—' : String(stats.crowned), key: 'var(--gold)' },
  ];
  return (
    <dl className="strip">
      {items.map((s) => (
        <div key={s.label}>
          <dt>
            <i style={{ background: s.key }} aria-hidden="true" />
            {s.label}
          </dt>
          <dd className="num">{s.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The King: the coin closest to the crown right now. INKING's own spot on the page, on the same ink as the banner. */
function KingCard({ t }: { t: TokenRow }) {
  const part = raised(t);
  const left = thresholdOf(t) - BigInt(t.principal);
  return (
    <Link href={`/token/${t.address}`} className="king">
      <InkBg />
      <div className="king-top">
        <span className="king-tag">
          <CrownMark />
          The King
        </span>
        <span className="muted">Closest to the crown</span>
      </div>
      <div className="king-coin">
        <span className="king-art">
          <CoinArt coin={t} size={64} />
          <span className="king-crown" aria-hidden="true">
            <CrownMark />
          </span>
        </span>
        <div>
          <strong>{t.name}</strong>
          <span className="num muted">${t.symbol}</span>
          <span className="king-mcap num">{mcap(t.priceE18)}</span>
        </div>
        <Sparkline points={t.spark} width={120} height={44} />
      </div>
      <div className="king-meter">
        <div>
          <span>
            <b className="num">{Math.floor(part * 100)}%</b> to the crown
          </span>
          <span className="num muted">{left > 0n ? `${usd(left, 0)} left` : 'Ready'}</span>
        </div>
        <span className="meter">
          <i style={{ transform: `scaleX(${part})` }} />
        </span>
      </div>
    </Link>
  );
}

/** The King's spot when there is nothing to crown yet, or nothing could be loaded. */
function KingEmpty({ failed }: { failed: boolean }) {
  const top = (
    <div className="king-top">
      <span className="king-tag">
        <CrownMark />
        The King
      </span>
    </div>
  );
  if (failed) {
    return (
      <div className="king king-empty" role="status">
        <InkBg />
        {top}
        <p className="muted">{COINS_ERROR}</p>
      </div>
    );
  }
  return (
    <Link href="/launch" className="king king-empty">
      <InkBg />
      {top}
      <div>
        <strong>The throne is empty.</strong>
        <p className="muted">The coin closest to the crown sits here. Launch one and it could be yours.</p>
      </div>
      <span className="btn primary">Launch a coin</span>
    </Link>
  );
}

/** A trending coin. The name link stretches over the whole card; the star sits above it, so no button is inside a link. */
function TrendCard({ t, rank }: { t: TokenRow; rank: number }) {
  return (
    <div className="trend has-stretch">
      <div className="trend-top">
        <span className="trend-rank num">{rank}</span>
        <CoinArt coin={t} size={40} />
        <div className="trend-name">
          <Link href={`/token/${t.address}`} className="stretch">
            <strong>{t.name}</strong>
          </Link>
          <span className="num muted">
            ${t.symbol} · {ago(t.createdAt)}
          </span>
        </div>
        <Star address={t.address} />
      </div>
      <div className="trend-mid">
        <div>
          <span className="muted">Market cap</span>
          <strong className="num">{mcap(t.priceE18)}</strong>
          <Change value={t.change24h} />
        </div>
        <Sparkline points={t.spark} width={112} height={40} />
      </div>
      <div className="trend-foot">
        <span>
          <span className="muted">24h vol</span> <b className="num">{usdShort(t.volume24h)}</b>
        </span>
        <CrownMeter token={t} />
      </div>
    </div>
  );
}

const skeleton = (k: number) => <div key={k} className="skeleton" style={{ height: 196 }} />;

/** The King and the three busiest coins, each asked of the server directly (not picked from the newest coins). */
export function KingRow() {
  const kings = useTokenList({ mode: 'CURVE', status: 'BONDING', sort: 'progress' }, 1);
  const hot = useTokenList({ sort: 'volume' }, 4);
  const king = kings.rows?.[0];
  const trending = hot.rows?.filter((t) => t.address !== king?.address).slice(0, 3);
  return (
    <div className="king-row">
      {king ? <KingCard t={king} /> : kings.rows === null && !kings.error ? skeleton(0) : <KingEmpty failed={kings.error} />}
      {trending
        ? trending.map((t, k) => <TrendCard key={t.address} t={t} rank={k + 1} />)
        : !hot.error && [1, 2, 3].map(skeleton)}
    </div>
  );
}
