'use client';

import Link from 'next/link';
import type { Abi } from 'viem';
import { useAccount, useReadContracts } from 'wagmi';
import { krakFlexStakeAbi } from '@krakink/shared';
import { InkBg } from '@/components/brand/InkBg';
import { CrownMark } from '@/components/brand/Crown';
import { CoinArt } from '@/components/CoinArt';
import { valueOf } from '@/components/CoinParts';
import { Icon } from '@/components/Icons';
import { BrandLogo } from '@/components/Logos';
import { CrownMeter } from '@/components/Market';
import type { StakePool, TokenRow } from '@/lib/api';
import { price, tokens, usd, usdShort } from '@/lib/format';
import { useApi } from '@/lib/live';
import { LIVE, stackFor } from '@/lib/net';

const STEPS = [
  { icon: 'crown', title: 'A coin reaches Uniswap', text: 'A Curve coin when it is crowned, a Direct coin at launch. Its pool opens here.' },
  { icon: 'stake', title: 'Stake the coin', text: 'Deposit any amount. There is no lock and no penalty.' },
  { icon: 'bolt', title: 'Earn on every swap', text: '0.5% of each buy and sell goes to stakers, paid in USDC.' },
  { icon: 'arrow', title: 'Claim or leave', text: 'Claim rewards whenever you like. Unstake any time.' },
] as const;

export default function StakePage() {
  const pools = useApi<StakePool[]>('/stakes', 10000);
  const nextUp = useApi<TokenRow[]>('/tokens?mode=CURVE&status=BONDING&sort=progress&limit=3', 15000);
  const { address: me } = useAccount();
  const raw = pools || [];
  // Live: the connected wallet's stake and rewards come straight from the staking contract.
  const { data: reads } = useReadContracts({
    contracts: raw.flatMap((p) => [
      { address: stackFor(p.token).stake, abi: krakFlexStakeAbi as Abi, functionName: 'positions', args: [p.token.address, me] },
      { address: stackFor(p.token).stake, abi: krakFlexStakeAbi as Abi, functionName: 'pending', args: [p.token.address, me] },
    ]),
    query: { enabled: LIVE && !!me && raw.length > 0, refetchInterval: 6000 },
  });
  const list = LIVE
    ? raw.map((p, i) => {
        const pos = reads?.[i * 2]?.result as readonly bigint[] | bigint | undefined;
        const pend = reads?.[i * 2 + 1]?.result;
        const staked = Array.isArray(pos) ? pos[0] : typeof pos === 'bigint' ? pos : 0n;
        return { ...p, mine: String(staked ?? 0n), pending: String(typeof pend === 'bigint' ? pend : 0n) };
      })
    : raw;
  const totalStaked = list.reduce((s, p) => s + valueOf(BigInt(p.staked), p.token.priceE18), 0n);
  const paidAll = list.reduce((s, p) => s + BigInt(p.paidAll), 0n);
  const pending = list.reduce((s, p) => s + BigInt(p.pending), 0n);
  const soon = nextUp || [];

  return (
    <div className="page wrap">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <Icon name="stake" size={15} />
            Stake
          </span>
          <h1>Stake coins, earn USDC</h1>
          <p>Every crowned coin and every Direct coin has a staking pool. Stakers share 0.5% of every swap on Uniswap, paid in USDC. No lock: unstake any time.</p>
        </div>
      </div>

      <div className="sum-row">
        <div className="sum hero">
              <InkBg />
          <span className="micro">Your rewards ready</span>
          <strong className="num hero-amt">
            <BrandLogo name="usdc" size={26} decorative />
            {usd(pending)}
          </strong>
          <small>{LIVE ? (me ? 'Across every pool you are in' : 'Connect a wallet to see yours') : 'Sample wallet'}</small>
        </div>
        <div className="sum">
          <span className="micro">Staked across pools</span>
          <strong className="num">{usdShort(totalStaked)}</strong>
          <small>
            {list.length} {list.length === 1 ? 'pool' : 'pools'} open
          </small>
        </div>
        <div className="sum">
          <span className="micro">Earned by stakers</span>
          <strong className="num">{usd(paidAll)}</strong>
          <small>All time, in USDC</small>
        </div>
      </div>

      <ol className="how">
        {STEPS.map((s, i) => (
          <li key={s.title}>
            <span className="how-ico">
              <Icon name={s.icon} size={18} />
            </span>
            <span className="num muted">0{i + 1}</span>
            <strong>{s.title}</strong>
            <p>{s.text}</p>
          </li>
        ))}
      </ol>

      <section className="panel">
        <div className="panel-head">
          <h2>Staking pools</h2>
          <span className="muted">Rewards come from real trades, so they move with volume.</span>
        </div>
        {pools === null ? (
          <div className="skeleton" style={{ height: 160, margin: 16 }} />
        ) : pools === false ? (
          <p className="empty">Couldn&apos;t load this right now. Retrying…</p>
        ) : list.length === 0 ? (
          <p className="empty">No crowned or Direct coin yet, so no staking pool is open.</p>
        ) : (
          <div className="tbl-scroll">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Staking pool</th>
                  <th>Price</th>
                  <th>Staked</th>
                  <th>Stakers</th>
                  <th>Rewards 24h</th>
                  <th>Rewards all time</th>
                  <th>Yearly rate</th>
                  <th>Your stake</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((p) => (
                  <tr key={p.token.address}>
                    <td>
                      <Link href={`/token/${p.token.address}`} className="coin-cell">
                        <CoinArt coin={p.token} size={34} />
                        <span>
                          <strong>{p.token.name}</strong>
                          <small className="num">${p.token.symbol}</small>
                        </span>
                      </Link>
                    </td>
                    <td className="num">{price(p.token.priceE18)}</td>
                    <td className="num">
                      {tokens(p.staked)}
                      <small className="sub-num">{usdShort(valueOf(BigInt(p.staked), p.token.priceE18))}</small>
                    </td>
                    <td className="num">{p.stakers}</td>
                    <td className="num">{usd(p.paid24h)}</td>
                    <td className="num">{usd(p.paidAll)}</td>
                    <td className="num">
                      {/* Nothing staked yet: a rate would be meaningless, and 0.0% in green reads like a result. */}
                      {BigInt(p.staked) === 0n ? <span className="muted">New pool</span> : <b className="up">{p.apr.toFixed(1)}%</b>}
                    </td>
                    <td className="num">
                      {BigInt(p.mine) > 0n ? (
                        <>
                          {tokens(p.mine)}
                          <small className="sub-num up">+{usd(p.pending)}</small>
                        </>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td>
                      <Link href={`/token/${p.token.address}#stake`} className="btn primary sm">
                        Stake
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="hint pad">
          Yearly rate = the last 24 hours of rewards, times 365, over the value staked. It changes with trading and is not a promise. Rewards sent to a pool with no
          stakers wait for its first staker.
        </p>

      </section>

      {soon.length > 0 && (
        <section className="panel soon">
          <div className="panel-head">
            <h2>
              <CrownMark /> Next to open
            </h2>
            <span className="muted">Pools open the moment these coins are crowned</span>
          </div>
          <div className="soon-list">
            {soon.map((t) => (
              <Link key={t.address} href={`/token/${t.address}`} className="soon-item">
                <CoinArt coin={t} size={40} />
                <span>
                  <strong>{t.name}</strong>
                  <small className="num muted">${t.symbol}</small>
                </span>
                <CrownMeter token={t} />
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
