'use client';

import Link from 'next/link';
import { InkBg } from '@/components/brand/InkBg';
import { BrandLogo } from '@/components/Logos';
import type { Abi } from 'viem';
import { useAccount } from 'wagmi';
import { krakCurveAbi, krakV4HookAbi } from '@krakink/shared';
import { Bars } from '@/components/Charts';
import { CoinArt } from '@/components/CoinArt';
import { useCreatorFees, type CreatorFees } from '@/components/CoinParts';
import { Icon } from '@/components/Icons';
import { CrownMeter } from '@/components/Market';
import type { SeriesPoint, TokenRow } from '@/lib/api';
import { usd, usdShort } from '@/lib/format';
import { useApi } from '@/lib/live';
import { deployment, LIVE } from '@/lib/net';
import { SAMPLE_CREATOR } from '@/lib/sample';
import { useTxRunner } from '@/lib/tx';
import { statusKind, TxNote } from '@/components/trade/TradeForm';

export default function CreatorsPage() {
  const { address } = useAccount();
  const me = LIVE ? address : SAMPLE_CREATOR;
  const { run, status, busy, kind, url } = useTxRunner();
  const list = useApi<TokenRow[]>(me ? `/tokens?creator=${me}&limit=200` : null, 6000);
  const series = useApi<SeriesPoint[]>('/series?bucket=21600&n=32', 30000);
  const coins = list || [];

  // Creator fees wait in the curve (Curve coin, before the crown) and in the Uniswap hook (after it, and always for Direct).
  const { feesOf, refetch } = useCreatorFees(coins);

  const rows = coins.map((t, i) => ({ t, fees: feesOf(i) }));
  const ready = rows.reduce((s, r) => s + (r.fees ? r.fees.curve + r.fees.hook : 0n), 0n);
  const earned = coins.reduce((s, t) => s + BigInt(t.creatorEarned), 0n);
  const bonus = coins.reduce((s, t) => s + BigInt(t.yieldHarvested) / 5n, 0n);
  const volume = coins.reduce((s, t) => s + BigInt(t.volume), 0n);

  function claim(items: { t: TokenRow; fees: CreatorFees }[]) {
    const steps: Parameters<typeof run>[0] = [];
    for (const { t, fees } of items) {
      // A Direct coin's `curve` is the launcher: its creator fees are only ever in the hook.
      if (t.mode !== 'DIRECT' && fees.curve > 0n)
        steps.push({ label: `Claim ${t.symbol}`, address: t.curve, abi: krakCurveAbi as Abi, functionName: 'claimCreatorFees' });
      if (fees.hook > 0n)
        steps.push({ label: `Claim ${t.symbol} (Uniswap)`, address: deployment.hook, abi: krakV4HookAbi as Abi, functionName: 'claimCreatorFees', args: [t.address] });
    }
    run(steps).then((r) => r && refetch());
  }
  const claimable = rows.filter((r): r is { t: TokenRow; fees: CreatorFees } => !!r.fees && r.fees.curve + r.fees.hook > 0n);

  return (
    <div className="page wrap">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <Icon name="creators" size={15} />
            Creator hub
          </span>
          <h1>Your creator fees</h1>
          <p>1.5% of every buy and sell on your coins, plus 20% of the interest a Curve coin&apos;s reserve earns. Paid in USDC, claim any time.</p>
        </div>
        <Link href="/launch" className="btn primary lg">
          <Icon name="plus" size={16} />
          Launch a coin
        </Link>
      </div>

      {!me ? (
        <div className="panel empty-card">
          <Icon name="wallet" size={28} />
          <strong>Connect a wallet to see the coins you launched</strong>
          <p>Your creator fees, earned and unclaimed, show here.</p>
        </div>
      ) : (
        <>
          <div className="sum-row four">
            <div className="sum hero">
              <InkBg />
              <span className="micro">Unclaimed creator fees</span>
              <strong className="num hero-amt">
                <BrandLogo name="usdc" size={26} decorative />
                {list ? usd(ready) : '—'}
              </strong>
              <button type="button" className="btn sm claim-all" disabled={!LIVE || busy || claimable.length === 0} onClick={() => claim(claimable)}>
                Claim all
              </button>
            </div>
            <div className="sum">
              <span className="micro">Creator fees earned</span>
              <strong className="num">{list ? usd(earned) : '—'}</strong>
              <small>All time: trading fees and reserve bonus</small>
            </div>
            <div className="sum">
              <span className="micro">Reserve bonus</span>
              <strong className="num">{list ? usd(bonus) : '—'}</strong>
              <small>20% of Tydro interest</small>
            </div>
            <div className="sum">
              <span className="micro">Volume on your coins</span>
              <strong className="num">{list ? usdShort(volume) : '—'}</strong>
              <small>
                {coins.length} {coins.length === 1 ? 'coin' : 'coins'} launched
              </small>
            </div>
          </div>

          {series && (
            <section className="panel">
              <div className="panel-head">
                <h2>All creators on INKING</h2>
                <span className="muted">Every creator, not just you · 6-hour steps, last 8 days</span>
              </div>
              <div className="panel-body">
                <Bars
                  data={series.map((p) => ({
                    t: p.t,
                    label: new Date(p.t * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
                    values: [Number(p.creator) / 1e6],
                  }))}
                  colors={['var(--royal)']}
                  format={(n) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`}
                  height={170}
                  caption="Creator fees earned by all creators on INKING, every 6 hours"
                  names={['Creator fees']}
                />
              </div>
            </section>
          )}

          <section className="panel">
            <div className="panel-head">
              <h2>Your coins</h2>
              <TxNote text={status} kind={statusKind(kind)} url={url} />
            </div>
            {list === null ? (
              <div className="skeleton" style={{ height: 140, margin: 16 }} />
            ) : list === false ? (
              <p className="empty">Couldn&apos;t load this right now. Retrying…</p>
            ) : coins.length === 0 ? (
              <p className="empty">
                You have not launched a coin yet. <Link href="/launch">Launch one</Link>
              </p>
            ) : (
              <div className="tbl-scroll">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Coin</th>
                      <th>Volume</th>
                      <th>Earned</th>
                      <th>Unclaimed</th>
                      <th>Stage</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ t, fees }) => {
                      const due = fees ? fees.curve + fees.hook : undefined;
                      return (
                        <tr key={t.address}>
                          <td>
                            <Link href={`/token/${t.address}`} className="coin-cell">
                              <CoinArt coin={t} size={34} />
                              <span>
                                <strong>{t.name}</strong>
                                <small className="num">${t.symbol}</small>
                              </span>
                            </Link>
                          </td>
                          <td className="num">{usdShort(t.volume)}</td>
                          <td className="num">{usd(t.creatorEarned)}</td>
                          <td className="num">
                            <b>{usd(due)}</b>
                          </td>
                          <td>
                            <CrownMeter token={t} />
                          </td>
                          <td>
                            <button type="button" className="btn primary sm" disabled={!LIVE || busy || !fees || !due} onClick={() => fees && claim([{ t, fees }])}>
                              Claim
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {!LIVE && <p className="hint pad">These are a sample creator&apos;s coins. Claiming turns on once contracts are deployed.</p>}
          </section>
        </>
      )}
    </div>
  );
}
