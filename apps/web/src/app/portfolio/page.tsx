'use client';

import Link from 'next/link';
import { InkBg } from '@/components/brand/InkBg';
import { useState } from 'react';
import { useAccount } from 'wagmi';
import { CoinArt } from '@/components/CoinArt';
import { useCreatorFees, valueOf } from '@/components/CoinParts';
import { Icon } from '@/components/Icons';
import { Change, CrownMeter, Sparkline } from '@/components/Market';
import type { Portfolio } from '@/lib/api';
import { mcap, price, short, tokens, usd } from '@/lib/format';
import { useApi } from '@/lib/live';
import { LIVE } from '@/lib/net';
import { SAMPLE_CREATOR } from '@/lib/sample';

type Tab = 'holdings' | 'staking' | 'launched';

export default function PortfolioPage() {
  const { address } = useAccount();
  const me = LIVE ? address : SAMPLE_CREATOR;
  const p = useApi<Portfolio>(me ? `/portfolio/${me}` : null, 10000);
  const [tab, setTab] = useState<Tab>('holdings');

  const held = p ? p.holdings.reduce((s, h) => s + valueOf(BigInt(h.balance), h.token.priceE18), 0n) : 0n;
  const staked = p ? p.staking.reduce((s, h) => s + valueOf(BigInt(h.staked), h.token.priceE18), 0n) : 0n;
  const rewards = p ? p.staking.reduce((s, h) => s + BigInt(h.pending), 0n) : 0n;
  // Unclaimed creator fees on the coins this wallet launched, read from the chain (Direct coins: hook only).
  const launched = p ? p.launched : [];
  const { feesOf } = useCreatorFees(launched);
  const unclaimed = launched.map((_, i) => feesOf(i));
  const creatorFees = unclaimed.every(Boolean) ? unclaimed.reduce((s, f) => s + (f ? f.curve + f.hook : 0n), 0n) : undefined;

  return (
    <div className="page wrap">
      <div className="page-head">
        <div className="me">
          {me && <span className="me-avatar" aria-hidden="true" />}
          <div>
            <span className="eyebrow">
              <Icon name="portfolio" size={15} />
              Portfolio {!LIVE && <span className="badge">Sample wallet</span>}
            </span>
            <h1>{me ? short(me) : 'Your portfolio'}</h1>
          </div>
        </div>
      </div>

      {!me ? (
        <div className="panel empty-card">
          <Icon name="wallet" size={28} />
          <strong>Connect a wallet to see your coins</strong>
          <p>Holdings, stakes, rewards and the coins you launched, in one place.</p>
        </div>
      ) : p === null ? (
        <div className="skeleton" style={{ height: 300 }} />
      ) : p === false ? (
        <p className="empty">Couldn&apos;t load this right now. Retrying…</p>
      ) : (
        <>
          <div className="sum-row four">
            <div className="sum hero">
              <InkBg />
              <span className="micro">Total value</span>
              <strong className="num">{usd(held + staked)}</strong>
              <small>At current price, before the 3% fee and price impact</small>
            </div>
            <div className="sum">
              <span className="micro">Staked</span>
              <strong className="num">{usd(staked)}</strong>
              <small>
                {p.staking.length} {p.staking.length === 1 ? 'pool' : 'pools'}
              </small>
            </div>
            <div className="sum">
              <span className="micro">Staking rewards</span>
              <strong className="num up">{usd(rewards)}</strong>
              <small>Ready to claim</small>
            </div>
            <div className="sum">
              <span className="micro">Creator fees · unclaimed</span>
              <strong className="num">{usd(creatorFees)}</strong>
              <small>
                <Link href="/creators">Open the creator hub</Link>
              </small>
            </div>
          </div>

          <section className="panel">
            <div className="panel-head">
              <div className="tabs" role="tablist" aria-label="Portfolio">
                {(
                  [
                    ['holdings', `Holdings · ${p.holdings.length}`],
                    ['staking', `Staking · ${p.staking.length}`],
                    ['launched', `Launched · ${p.launched.length}`],
                  ] as const
                ).map(([k, l]) => (
                  <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
                    {l}
                  </button>
                ))}
              </div>
            </div>
            <div className="tbl-scroll">
              {tab === 'holdings' && p.holdings.length === 0 && (
                <p className="empty">
                  No coins in this wallet yet. <Link href="/">Explore coins</Link>
                </p>
              )}
              {tab === 'holdings' && p.holdings.length > 0 && (
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Coin</th>
                      <th>Balance</th>
                      <th>Price</th>
                      <th>24h</th>
                      <th>Value</th>
                      <th>24h chart</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.holdings.map((h) => (
                      <tr key={h.token.address}>
                        <td>
                          <Link href={`/token/${h.token.address}`} className="coin-cell">
                            <CoinArt coin={h.token} size={34} />
                            <span>
                              <strong>{h.token.name}</strong>
                              <small className="num">${h.token.symbol}</small>
                            </span>
                          </Link>
                        </td>
                        <td className="num">{tokens(h.balance)}</td>
                        <td className="num">{price(h.token.priceE18)}</td>
                        <td>
                          <Change value={h.token.change24h} />
                        </td>
                        <td className="num">
                          <b>{usd(valueOf(BigInt(h.balance), h.token.priceE18))}</b>
                        </td>
                        <td>
                          <Sparkline points={h.token.spark} width={90} height={26} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {tab === 'staking' && p.staking.length === 0 && (
                <p className="empty">
                  You are not staking any coin yet. <Link href="/stake">See staking pools</Link>
                </p>
              )}
              {tab === 'staking' && p.staking.length > 0 && (
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Staking pool</th>
                      <th>Staked</th>
                      <th>Value</th>
                      <th>Rewards</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {p.staking.map((s) => (
                      <tr key={s.token.address}>
                        <td>
                          <Link href={`/token/${s.token.address}`} className="coin-cell">
                            <CoinArt coin={s.token} size={34} />
                            <span>
                              <strong>{s.token.name}</strong>
                              <small className="num">${s.token.symbol}</small>
                            </span>
                          </Link>
                        </td>
                        <td className="num">{tokens(s.staked)}</td>
                        <td className="num">{usd(valueOf(BigInt(s.staked), s.token.priceE18))}</td>
                        <td className="num up">{usd(s.pending)}</td>
                        <td>
                          <Link href={`/token/${s.token.address}#stake`} className="btn sm">
                            Manage
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {tab === 'launched' && p.launched.length === 0 && (
                <p className="empty">
                  You have not launched a coin yet. <Link href="/launch">Launch one</Link>
                </p>
              )}
              {tab === 'launched' && p.launched.length > 0 && (
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Coin</th>
                      <th>Market cap</th>
                      <th>Creator fees earned</th>
                      <th>Stage</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.launched.map((t) => (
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
                        <td className="num">{mcap(t.priceE18)}</td>
                        <td className="num">{usd(t.creatorEarned)}</td>
                        <td>
                          <CrownMeter token={t} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
