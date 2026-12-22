'use client';

import Link from 'next/link';
import { InkBg } from '@/components/brand/InkBg';
import { useState } from 'react';
import { Donut, Legend } from '@/components/Charts';
import { CoinArt } from '@/components/CoinArt';
import { Icon } from '@/components/Icons';
import { BrandLogo } from '@/components/Logos';
import { CrownMeter } from '@/components/Market';
import type { ReserveInfo } from '@/lib/api';
import { usd } from '@/lib/format';
import { useApi, useLive, useNow } from '@/lib/live';
import { SAMPLE } from '@/lib/net';

const SPLIT = [
  { label: 'Uniswap liquidity at the crown', share: 0.7, color: 'var(--up)' },
  { label: 'Creators', share: 0.2, color: 'var(--royal)' },
  { label: 'INKING', share: 0.1, color: 'var(--text)' },
];

/** Interest counted up every tenth of a second from the reserve size and rate: an estimate between real harvests. */
function Ticker({ info, apy }: { info: ReserveInfo; apy: number }) {
  const now = useNow(100);
  const [t0] = useState(() => Date.now());
  const perSec = ((Number(info.inTydro) / 1e6) * apy) / 31_536_000;
  const v = Number(info.interest) / 1e6 + (perSec * (now - t0)) / 1000;
  return (
    <strong className="num ticker hero-amt">
      <BrandLogo name="usdc" size={30} decorative />${v.toLocaleString('en-US', { minimumFractionDigits: 5, maximumFractionDigits: 5 })}
    </strong>
  );
}

export default function ReservePage() {
  const info = useApi<ReserveInfo>('/reserve', 15000);
  const { market } = useLive();
  const realApy = market.apy;

  return (
    <div className="page wrap">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <Icon name="reserve" size={15} />
            Reserve
          </span>
          <h1>The reserve earns while it waits</h1>
          <p>The USDC behind every curve does not sit still. 90% earns interest in Tydro, Ink&apos;s lending market. 10% stays ready so sells are paid at once.</p>
        </div>
      </div>

      {info === null ? (
        <div className="skeleton" style={{ height: 260 }} />
      ) : info === false ? (
        <p className="empty">Couldn&apos;t load this right now. Retrying…</p>
      ) : (
        <>
          <div className="vault">
            <div className="vault-main">
              <InkBg />
              <span className="micro">Interest earned · estimated</span>
              <Ticker info={info} apy={realApy ?? info.apy} />
              <p>
                <BrandLogo name="tydro" size={16} decorative /> Tydro USDC rate <b className="num">{((realApy ?? info.apy) * 100).toFixed(2)}%</b> a year
                {realApy !== undefined ? ' · live from Ink' : SAMPLE ? ' (sample rate)' : ''}
              </p>
            </div>
            <dl className="vault-figs">
              <div>
                <dt>USDC behind curves</dt>
                <dd className="num">{usd(info.principal)}</dd>
              </div>
              <div>
                <dt>
                  <BrandLogo name="tydro" size={16} decorative />
                  Earning in Tydro
                </dt>
                <dd className="num">{usd(info.inTydro)}</dd>
              </div>
              <div>
                <dt>
                  <i style={{ background: 'var(--lavender)' }} />
                  Kept ready for sells
                </dt>
                <dd className="num">{usd(info.buffer)}</dd>
              </div>
              <div className="vault-bar" aria-hidden="true">
                <i style={{ flex: 9, background: 'var(--royal)' }} />
                <i style={{ flex: 1, background: 'var(--lavender)' }} />
              </div>
            </dl>
            <div className="vault-split">
              <h3>Where the interest goes</h3>
              <div className="vault-split-in">
                <Donut parts={SPLIT.map((s) => ({ value: s.share, color: s.color, label: s.label }))} size={124} center={<b className="num">100%</b>} />
                <Legend items={SPLIT.map((s) => ({ color: s.color, label: s.label, value: `${s.share * 100}%` }))} />
              </div>
            </div>
          </div>

          <div className="facts">
            <div>
              <Icon name="bolt" size={18} />
              <strong>Sells never wait</strong>
              <p>If a sale needs more than the ready 10%, the curve pulls the rest from Tydro in the same transaction.</p>
            </div>
            <div>
              <Icon name="creators" size={18} />
              <strong>Creators get a bonus</strong>
              <p>20% of the interest goes to the coin&apos;s creator, on top of their 1.5% of every trade.</p>
            </div>
            <div>
              <Icon name="stake" size={18} />
              <strong>At the crown it moves</strong>
              <p>When a coin is crowned, its reserve leaves Tydro. 2% goes to INKING; the rest becomes locked Uniswap v4 liquidity.</p>
            </div>
          </div>

          <section className="panel">
            <div className="panel-head">
              <h2>By coin</h2>
              <span className="muted">Only coins still on their curve hold a reserve</span>
            </div>
            {info.rows.length === 0 ? (
              <p className="empty">No coin is on its curve right now, so no reserve is held.</p>
            ) : (
              <div className="tbl-scroll">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Coin</th>
                      <th>Behind the curve</th>
                      <th>In Tydro</th>
                      <th>Ready for sells</th>
                      <th>Interest earned</th>
                      <th>Stage</th>
                    </tr>
                  </thead>
                  <tbody>
                    {info.rows.map((r) => (
                      <tr key={r.token.address}>
                        <td>
                          <Link href={`/token/${r.token.address}`} className="coin-cell">
                            <CoinArt coin={r.token} size={32} />
                            <span>
                              <strong>{r.token.name}</strong>
                              <small className="num">${r.token.symbol}</small>
                            </span>
                          </Link>
                        </td>
                        <td className="num">{usd(r.principal)}</td>
                        <td className="num">{usd(r.inTydro)}</td>
                        <td className="num">{usd(r.buffer)}</td>
                        <td className="num up">{usd(r.interest)}</td>
                        <td>
                          <CrownMeter token={r.token} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
