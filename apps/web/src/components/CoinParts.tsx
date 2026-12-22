'use client';

import { useEffect, useState } from 'react';
import { erc20Abi, type Abi, type Address } from 'viem';
import { useAccount, useReadContract, useReadContracts } from 'wagmi';
import { krakCurveAbi, krakV4HookAbi } from '@krakink/shared';
import { thresholdOf } from '@/lib/amount';
import type { Holder, Portfolio, TokenRow, TradeRow } from '@/lib/api';
import { ago, price, short, tokens, usd } from '@/lib/format';
import { useApi } from '@/lib/live';
import { deployment, LIVE } from '@/lib/net';
import { SAMPLE_CREATOR, sampleClaimable } from '@/lib/sample';
import { CrownMark } from './brand/Crown';
import { Icon } from './Icons';
import { BrandLogo } from './Logos';

/** An address that copies itself when pressed. */
export function Addr({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(id);
  }, [copied]);
  return (
    <button
      type="button"
      className="addr"
      aria-label={`Copy ${label.toLowerCase()} address`}
      onClick={() =>
        navigator.clipboard
          ?.writeText(value)
          .then(() => setCopied(true))
          .catch(() => {})
      }
    >
      <span className="muted">{label}</span>
      <span className="num">{copied ? 'Copied' : short(value)}</span>
      <Icon name={copied ? 'check' : 'copy'} size={13} />
    </button>
  );
}

/** USD value of a token balance (18 decimals) at priceE18. */
export const valueOf = (balance: bigint, priceE18: string) => (balance * BigInt(priceE18)) / 10n ** 30n;

/** Unclaimed creator fees of one coin: in its curve (Curve coin before the crown) and in the Uniswap hook. */
export type CreatorFees = { curve: bigint; hook: bigint };

type Read = { address: Address; abi: Abi; functionName: string; args?: readonly unknown[] };

/**
 * Unclaimed creator fees for each coin, read from the chain. A Curve coin keeps them in its curve before the crown
 * and in the hook after it; a Direct coin only ever in the hook (its `curve` is the Direct launcher, which has no
 * creatorFees()). `feesOf` is undefined while the reads are loading.
 */
export function useCreatorFees(coins: TokenRow[]) {
  const contracts: Read[] = [];
  const at: { curve?: number; hook: number }[] = [];
  for (const t of coins) {
    const curve = t.mode === 'DIRECT' ? undefined : contracts.push({ address: t.curve, abi: krakCurveAbi as Abi, functionName: 'creatorFees' }) - 1;
    const hook = contracts.push({ address: deployment.hook, abi: krakV4HookAbi as Abi, functionName: 'creatorFees', args: [t.address] }) - 1;
    at.push({ curve, hook });
  }
  const { data: reads, refetch } = useReadContracts({
    contracts,
    query: { enabled: LIVE && contracts.length > 0, refetchInterval: 6000 },
  });
  const feesOf = (i: number): CreatorFees | undefined => {
    const t = coins[i];
    const idx = at[i];
    if (!t || !idx) return undefined;
    if (!LIVE) return { curve: sampleClaimable(t.address), hook: 0n };
    const curve = idx.curve === undefined ? 0n : reads?.[idx.curve]?.result;
    const hook = reads?.[idx.hook]?.result;
    return typeof curve === 'bigint' && typeof hook === 'bigint' ? { curve, hook } : undefined;
  };
  return { feesOf, refetch };
}

export function TradesTable({ trades, symbol }: { trades: TradeRow[]; symbol: string }) {
  const recent = trades.slice(-60).reverse();
  if (recent.length === 0) return <p className="empty">No trades yet. The first buy draws the first candle.</p>;
  return (
    <div className="tbl-scroll">
      <table className="tbl">
        <thead>
          <tr>
            <th>Trader</th>
            <th>Side</th>
            <th>USDC</th>
            <th className="hide-s">{symbol}</th>
            <th className="hide-s">Price</th>
            <th>Fee paid</th>
            <th>Age</th>
          </tr>
        </thead>
        <tbody>
          {recent.map((x) => (
            <tr key={x.id}>
              <td className="num">{short(x.trader)}</td>
              <td>
                <span className={`side ${x.isBuy ? 'buy' : 'sell'}`}>{x.isBuy ? 'Buy' : 'Sell'}</span>
                {x.venue === 'V4' && <span className="tag">v4</span>}
              </td>
              <td className="num">{usd(x.quoteAmount)}</td>
              <td className="num hide-s">{tokens(x.tokenAmount)}</td>
              <td className="num hide-s">{price(x.priceE18)}</td>
              <td className="num muted">{usd(x.tax)}</td>
              <td className="num muted">{ago(x.timestamp)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const TAGS = { creator: 'Creator', curve: 'Curve', launcher: 'Launcher', pool: 'Uniswap pool', staking: 'Staking', burned: 'Burned' } as const;

export function HoldersTable({ token }: { token: TokenRow }) {
  const list = useApi<Holder[]>(`/holders/${token.address}`, 15000);
  if (list === null) return <div className="skeleton" style={{ height: 200, margin: 16 }} />;
  if (list === false) return <p className="empty">Couldn&apos;t load this right now. Retrying…</p>;
  const top10 = list
    .filter((h) => h.tag !== 'curve' && h.tag !== 'launcher' && h.tag !== 'pool' && h.tag !== 'staking' && h.tag !== 'burned')
    .slice(0, 10)
    .reduce((s, h) => s + h.share, 0);
  return (
    <>
      <p className="holders-note">
        Top 10 wallets hold <b className="num">{top10.toFixed(2)}%</b>. Contracts are marked; their coins are not anyone&apos;s to sell.
      </p>
      <div className="tbl-scroll">
        <table className="tbl">
          <thead>
            <tr>
              <th>#</th>
              <th style={{ textAlign: 'left' }}>Holder</th>
              <th>{token.symbol}</th>
              <th>Share</th>
            </tr>
          </thead>
          <tbody>
            {list.map((h, i) => (
              <tr key={h.address}>
                <td className="num muted">{i + 1}</td>
                <td style={{ textAlign: 'left' }}>
                  <span className="num">{short(h.address)}</span>
                  {h.tag && <span className={`tag ${h.tag}`}>{TAGS[h.tag]}</span>}
                </td>
                <td className="num">{tokens(h.balance)}</td>
                <td>
                  <span className="share">
                    <span className="meter">
                      <i style={{ transform: `scaleX(${Math.min(1, h.share / 100)})` }} />
                    </span>
                    <span className="num">{h.share.toFixed(2)}%</span>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function About({ token }: { token: TokenRow }) {
  const direct = token.mode === 'DIRECT';
  // A Direct coin has no curve: its `curve` field holds the Direct launcher.
  const rows: [string, string][] = direct
    ? [
        ['Coin', token.address],
        ['Creator', token.creator],
      ]
    : [
        ['Coin', token.address],
        ['Curve', token.curve],
        ['Creator', token.creator],
      ];
  return (
    <div className="about">
      <p>{token.description || 'The creator has not written anything about this coin.'}</p>
      {(token.website || token.x || token.telegram) && (
        <div className="links">
          {token.website && (
            <a href={token.website} target="_blank" rel="noopener noreferrer nofollow" className="btn sm">
              <Icon name="globe" size={14} />
              Website
            </a>
          )}
          {token.x && (
            <a href={token.x} target="_blank" rel="noopener noreferrer nofollow" className="btn sm">
              <Icon name="xlogo" size={14} />X
            </a>
          )}
          {token.telegram && (
            <a href={token.telegram} target="_blank" rel="noopener noreferrer nofollow" className="btn sm">
              <Icon name="send" size={14} />
              Telegram
            </a>
          )}
        </div>
      )}
      <dl className="kv about-kv">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>
              <Addr label={k} value={v} />
            </dd>
          </div>
        ))}
        <div>
          <dt>Launched</dt>
          <dd>{new Date(Number(token.createdAt) * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</dd>
        </div>
        <div>
          <dt>Supply</dt>
          <dd className="num">1,000,000,000 · fixed</dd>
        </div>
        <div>
          <dt>Trade fee</dt>
          <dd className="num">3% buy · 3% sell, in USDC</dd>
        </div>
        <div>
          <dt>{direct ? 'Liquidity' : 'Liquidity after the crown'}</dt>
          <dd>Uniswap v4, locked for good</dd>
        </div>
      </dl>
    </div>
  );
}

/** Your coins and what they are worth. */
export function Position({ token }: { token: TokenRow }) {
  const { address: me } = useAccount();
  const { data: bal } = useReadContract({
    address: token.address,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: me ? [me] : undefined,
    query: { enabled: LIVE && !!me, refetchInterval: 5000 },
  });
  const sample = useApi<Portfolio>(LIVE ? null : `/portfolio/${SAMPLE_CREATOR}`, 30000);
  const balance = LIVE ? bal : sample ? BigInt(sample.holdings.find((h) => h.token.address === token.address)?.balance ?? '0') : undefined;
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Your position</h3>
        {!LIVE && <span className="badge">Sample wallet</span>}
      </div>
      {LIVE && !me ? (
        <p className="hint pad">Connect a wallet to see your coins.</p>
      ) : (
        <dl className="kv">
          <div>
            <dt>You hold</dt>
            <dd className="num">
              {tokens(balance)} {token.symbol}
            </dd>
          </div>
          <div>
            <dt>Worth at current price</dt>
            <dd className="num">{balance === undefined ? '—' : usd(valueOf(balance, token.priceE18))}</dd>
          </div>
          <div>
            <dt>Share of supply</dt>
            <dd className="num">{balance === undefined ? '—' : `${(Number(balance / 10n ** 14n) / 1e11).toFixed(3)}%`}</dd>
          </div>
        </dl>
      )}
      {!(LIVE && !me) && <p className="hint pad">Before the 3% fee and price impact.</p>}
    </section>
  );
}

/** Where every trade's 3% goes, drawn as one bar. */
export function FeeSplit({ token }: { token: TokenRow }) {
  // Direct: stakers from the first trade. Curve: saved for the coin's Uniswap liquidity until the crown, stakers after.
  const stakersLabel =
    token.mode === 'DIRECT' ? 'Stakers, from launch' : token.status === 'BONDING' ? 'Uniswap liquidity until the crown, then stakers' : 'Stakers';
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Where the 3% goes</h3>
        <span className="num muted">{usd(token.taxTotal)} so far</span>
      </div>
      <div className="panel-body split">
        <div className="split-bar" aria-hidden="true">
          <i className="a" />
          <i className="b" />
          <i className="c" />
        </div>
        <ul>
          <li>
            <i className="a" />
            <span>Creator</span>
            <b className="num">1.5%</b>
          </li>
          <li>
            <i className="b" />
            <span>INKING</span>
            <b className="num">1.0%</b>
          </li>
          <li>
            <i className="c" />
            <span>{stakersLabel}</span>
            <b className="num">0.5%</b>
          </li>
        </ul>
      </div>
    </section>
  );
}

export function CrownCard({ token, part }: { token: TokenRow; part: number }) {
  if (token.mode === 'DIRECT') {
    return (
      <section className="crown-card done">
        <span className="crown-ico direct">
          <Icon name="bolt" size={20} />
        </span>
        <div>
          <strong>
            Direct launch. Trading on <BrandLogo name="uniswap" size={18} decorative /> Uniswap v4 from the first block.
          </strong>
          <p>The whole supply went into a pool locked for good. Stakers share 0.5% of every swap, paid in USDC.</p>
        </div>
        <a href="#stake" className="btn soft sm">
          Stake {token.symbol}
        </a>
      </section>
    );
  }
  if (token.status === 'GRADUATED') {
    // Crowned, but the move to Uniswap has not been sent yet: no trading and no staking until it lands.
    return (
      <section className="crown-card done">
        <span className="crown-ico">
          <CrownMark />
        </span>
        <div>
          <strong>Crowned, moving to Uniswap.</strong>
          <p>Anyone can send the move; trading resumes once it lands.</p>
        </div>
      </section>
    );
  }
  if (token.status !== 'BONDING') {
    return (
      <section className="crown-card done">
        <span className="crown-ico">
          <CrownMark />
        </span>
        <div>
          <strong>
            Crowned. Trading on <BrandLogo name="uniswap" size={18} decorative /> Uniswap v4.
          </strong>
          <p>Liquidity is locked for good. Stakers now share 0.5% of every swap, paid in USDC.</p>
        </div>
        <a href="#stake" className="btn soft sm">
          Stake {token.symbol}
        </a>
      </section>
    );
  }
  const goal = thresholdOf(token);
  const left = goal > BigInt(token.principal) ? goal - BigInt(token.principal) : 0n;
  return (
    <section className="crown-card">
      <div className="crown-top">
        <span>
          <b>Raised toward the crown</b>
          <span className="num muted">
            {' '}
            {usd(token.principal, 0)} of {usd(goal, 0)}
          </span>
        </span>
        <span className="num crown-pct">{Math.floor(part * 100)}%</span>
      </div>
      <div className="crown-track">
        <span className="meter">
          <i style={{ transform: `scaleX(${part})` }} />
        </span>
        <span className="crown-end" aria-hidden="true">
          <CrownMark />
        </span>
      </div>
      <p className="hint">
        {usd(left, 0)} more and this coin is crowned: 2% of the USDC raised goes to INKING, the rest moves to Uniswap v4 as liquidity locked for good, and staking opens.
      </p>
    </section>
  );
}
