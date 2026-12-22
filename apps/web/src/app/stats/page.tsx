'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Bars, Donut, Legend } from '@/components/Charts';
import { CoinArt } from '@/components/CoinArt';
import { Icon } from '@/components/Icons';
import type { SeriesPoint, TokenRow } from '@/lib/api';
import { usd, usdShort } from '@/lib/format';
import { useApi, useLive } from '@/lib/live';

const RANGES = {
  '2d': { bucket: 3600, n: 48, step: 'hour' },
  '8d': { bucket: 21_600, n: 32, step: '6 hours' },
} as const;

const label = (t: number, bucket: number) =>
  new Date(t * 1000).toLocaleString('en-GB', bucket < 21_600 ? { weekday: 'short', hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const money = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: n < 100 ? 2 : 0 })}`;
const coins = (n: number) => `${n} ${n === 1 ? 'coin' : 'coins'}`;
const FAILED = "Couldn't load this right now. Retrying…";

export default function StatsPage() {
  const [range, setRange] = useState<keyof typeof RANGES>('8d');
  const r = RANGES[range];
  const series = useApi<SeriesPoint[]>(`/series?bucket=${r.bucket}&n=${r.n}`, 20000);
  const { stats, tokens } = useLive();
  const topList = useApi<TokenRow[]>('/tokens?sort=volume&limit=6', 20000);

  const creators = Number(stats?.creatorEarned ?? 0) / 1e6;
  const stakers = Number(stats?.stakerRewards ?? 0) / 1e6;
  const protocol = Number(stats?.protocolFees ?? 0) / 1e6;
  // Estimated: the 0.5% share of every fee, less what stakers got, is what Curve coins saved for their Uniswap liquidity.
  // INKING's share is a third of the 3%, so the whole tax is three times it.
  const taxAll = stats?.protocolTax !== undefined ? (Number(stats.protocolTax) * 3) / 1e6 : (tokens ?? []).reduce((s, t) => s + Number(t.taxTotal), 0) / 1e6;
  const liquidity = Math.max(0, taxAll / 6 - stakers);
  // Three stages: Curve coins on their curve, Curve coins crowned, Direct coins (never on a curve, never crowned).
  const list = tokens ?? [];
  const direct = stats?.direct ?? list.filter((t) => t.mode === 'DIRECT').length;
  const crowned = stats?.crowned ?? list.filter((t) => t.mode !== 'DIRECT' && t.status !== 'BONDING').length;
  const total = stats?.tokens ?? list.length;
  const onCurve = Math.max(0, total - crowned - direct);
  const top = topList || [...(tokens ?? [])].sort((a, b) => Number(BigInt(b.volume) - BigInt(a.volume))).slice(0, 6);
  const topMax = Number(top[0]?.volume ?? 1);

  const kpis = [
    { label: 'Total volume', value: usdShort(stats?.volume), icon: 'swap' },
    { label: '24h volume', value: usdShort(stats?.volume24h), icon: 'clock' },
    { label: 'Coins launched', value: stats ? String(stats.tokens) : '—', icon: 'plus' },
    { label: 'Crowned', value: stats?.crowned === undefined ? '—' : String(stats.crowned), icon: 'crown' },
    { label: 'Earned by creators', value: usd(stats?.creatorEarned), icon: 'creators' },
    { label: 'Earned by stakers', value: usd(stats?.stakerRewards), icon: 'stake' },
    { label: 'Earned by INKING', value: usd(stats?.protocolFees), icon: 'bolt' },
    { label: 'Reserve interest', value: usd(stats?.yieldHarvested), icon: 'reserve' },
  ] as const;

  return (
    <div className="page wrap">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <Icon name="stats" size={15} />
            Stats
          </span>
          <h1>INKING in numbers</h1>
          <p>Every figure comes from trades on the chain. Nothing is estimated except where it says so.</p>
        </div>
        <div className="seg" role="group" aria-label="Range">
          {(Object.keys(RANGES) as (keyof typeof RANGES)[]).map((k) => (
            <button key={k} type="button" aria-pressed={range === k} onClick={() => setRange(k)}>
              {k === '2d' ? '48 hours' : '8 days'}
            </button>
          ))}
        </div>
      </div>

      <dl className="kpis">
        {kpis.map((k) => (
          <div key={k.label}>
            <dt>
              <span className="kpi-ico">
                <Icon name={k.icon} size={15} />
              </span>
              {k.label}
            </dt>
            <dd className="num">{k.value}</dd>
          </div>
        ))}
      </dl>

      <div className="stats-grid">
        <section className="panel wide">
          <div className="panel-head">
            <h2>Volume</h2>
            <span className="muted">USDC traded, every {r.step}</span>
          </div>
          <div className="panel-body">
            {series ? (
              <Bars
                data={series.map((p) => ({ t: p.t, label: label(p.t, r.bucket), values: [Number(p.volume) / 1e6] }))}
                colors={['var(--royal)']}
                format={money}
                height={220}
                caption={`USDC traded, every ${r.step}`}
                names={['Volume']}
              />
            ) : series === false ? (
              <p className="empty">{FAILED}</p>
            ) : (
              <div className="skeleton" style={{ height: 240 }} />
            )}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Where the fees went</h2>
            <span className="muted">All time</span>
          </div>
          <div className="panel-body donut-row">
            <Donut
              parts={[
                { value: creators, color: 'var(--royal)', label: 'Creators' },
                { value: protocol, color: 'var(--text)', label: 'INKING' },
                { value: stakers, color: 'var(--up)', label: 'Stakers' },
                { value: liquidity, color: 'var(--lavender)', label: 'Liquidity' },
              ]}
              center={
                <>
                  <b className="num">{usdShort(BigInt(Math.round((creators + protocol + stakers + liquidity) * 1e6)))}</b>
                  <small>in fees</small>
                </>
              }
            />
            <Legend
              items={[
                { color: 'var(--royal)', label: 'Creators', value: money(creators) },
                { color: 'var(--text)', label: 'INKING', value: money(protocol) },
                { color: 'var(--up)', label: 'Stakers', value: money(stakers) },
                { color: 'var(--lavender)', label: 'Liquidity · estimated', value: money(liquidity) },
              ]}
            />
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Fees by step</h2>
            <span className="muted">Creators · INKING · stakers &amp; liquidity</span>
          </div>
          <div className="panel-body">
            {series ? (
              <Bars
                data={series.map((p) => ({ t: p.t, label: label(p.t, r.bucket), values: [Number(p.creator) / 1e6, Number(p.protocol) / 1e6, Number(p.stakers) / 1e6] }))}
                colors={['var(--royal)', 'var(--text)', 'var(--up)']}
                format={money}
                height={160}
                caption={`Trading fees by who gets them, every ${r.step}`}
                names={['Creators', 'INKING', 'Stakers and liquidity']}
              />
            ) : series === false ? (
              <p className="empty">{FAILED}</p>
            ) : (
              <div className="skeleton" style={{ height: 180 }} />
            )}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Coins by stage</h2>
          </div>
          <div className="panel-body donut-row">
            <Donut
              parts={[
                { value: onCurve, color: 'var(--lavender)', label: 'On the curve' },
                { value: crowned, color: 'var(--royal)', label: 'Crowned' },
                { value: direct, color: 'var(--up)', label: 'Direct' },
              ]}
              center={
                <>
                  <b className="num">{total}</b>
                  <small>{total === 1 ? 'coin' : 'coins'}</small>
                </>
              }
            />
            <Legend
              items={[
                { color: 'var(--lavender)', label: 'On the curve', value: String(onCurve) },
                { color: 'var(--royal)', label: 'Crowned', value: String(crowned) },
                { color: 'var(--up)', label: 'Direct', value: String(direct) },
              ]}
            />
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Launches</h2>
            <span className="muted">New coins, every {r.step}</span>
          </div>
          <div className="panel-body">
            {series ? (
              <Bars
                data={series.map((p) => ({ t: p.t, label: label(p.t, r.bucket), values: [p.launches] }))}
                colors={['var(--lavender)']}
                format={coins}
                height={160}
                caption={`New coins, every ${r.step}`}
                names={['Launches']}
              />
            ) : series === false ? (
              <p className="empty">{FAILED}</p>
            ) : (
              <div className="skeleton" style={{ height: 180 }} />
            )}
          </div>
        </section>

        <section className="panel full">
          <div className="panel-head">
            <h2>Most traded coins</h2>
            <span className="muted">All-time volume</span>
          </div>
          <ul className="hbars">
            {top.map((t) => (
              <li key={t.address}>
                <Link href={`/token/${t.address}`}>
                  <CoinArt coin={t} size={28} />
                  <span className="hb-name">{t.name}</span>
                  <span className="hb-bar">
                    <i style={{ transform: `scaleX(${Number(t.volume) / topMax})` }} />
                  </span>
                  <b className="num">{usdShort(t.volume)}</b>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
