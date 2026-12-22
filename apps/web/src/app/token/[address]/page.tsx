'use client';

import Link from 'next/link';
import { use, useEffect, useRef, useState } from 'react';
import { About, Addr, CrownCard, FeeSplit, HoldersTable, Position, TradesTable } from '@/components/CoinParts';
import { CoinArt } from '@/components/CoinArt';
import { Icon } from '@/components/Icons';
import { Change, StatusBadge, Star } from '@/components/Market';
import { PriceChart } from '@/components/PriceChart';
import { CurveTrade } from '@/components/trade/CurveTrade';
import { Reserve } from '@/components/trade/Reserve';
import { Stake } from '@/components/trade/Stake';
import { V4Trade } from '@/components/trade/V4Trade';
import { raised } from '@/lib/amount';
import { api, type TokenRow, type TradeRow } from '@/lib/api';
import { ago, mcap, price, usd, usdShort } from '@/lib/format';

type Detail = { token: TokenRow; trades: TradeRow[] };
type Tab = 'trades' | 'holders' | 'about';

/** How long a just-launched coin may be unknown to the backend before "no coin here" is shown. */
const SETUP_WAIT_MS = 60_000;

export default function CoinPage({
  params,
  searchParams,
}: {
  params: Promise<{ address: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { address } = use(params);
  // `?new=1`: the launch form sent us here right after the launch, before the backend may have seen the coin.
  const fresh = use(searchParams).new === '1';
  const [data, setData] = useState<Detail | null>(null);
  /** 'setup': not found yet, but just launched. 'gone': not found. */
  const [missing, setMissing] = useState<false | 'setup' | 'gone'>(false);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<Tab>('trades');
  const [shared, setShared] = useState(false);
  const opened = useRef(0);

  useEffect(() => {
    let live = true;
    opened.current = Date.now();
    const load = () =>
      api<Detail>(`/tokens/${address}`)
        .then((d) => {
          if (!live) return;
          setData(d);
          setMissing(false);
          setFailed(false);
        })
        .catch((e: unknown) => {
          if (!live) return;
          // "No such coin" ends the wait, except right after a launch; any other error is asked again.
          if (/not found|404/i.test(String(e))) {
            setFailed(false);
            setMissing(fresh && Date.now() - opened.current < SETUP_WAIT_MS ? 'setup' : 'gone');
          } else setFailed(true);
        });
    load();
    const id = setInterval(load, 4000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [address, fresh]);

  if (!data) {
    return (
      <div className="coin wrap">
        {missing === 'gone' ? (
          <div className="t-missing">
            <h1>No coin at this address</h1>
            <p>It may not have been launched here, or the address has a typo.</p>
            <Link href="/" className="btn primary">
              Explore coins
            </Link>
          </div>
        ) : missing === 'setup' ? (
          <div className="t-missing" role="status">
            <h1>Your coin is being set up</h1>
            <p>This takes a few seconds.</p>
          </div>
        ) : failed ? (
          <div className="t-missing" role="status">
            <p>Couldn&apos;t load this right now. Retrying…</p>
          </div>
        ) : (
          <div className="coin-skel">
            <div className="skeleton" style={{ height: 72 }} />
            <div className="skeleton" style={{ height: 76 }} />
            <div className="skeleton" style={{ height: 420 }} />
          </div>
        )}
      </div>
    );
  }

  const { token: t, trades } = data;
  const part = raised(t);
  const share = () => {
    navigator.clipboard
      ?.writeText(window.location.href)
      .then(() => {
        setShared(true);
        setTimeout(() => setShared(false), 1400);
      })
      .catch(() => {});
  };

  return (
    <div className="coin wrap">
      <Link href="/" className="back">
        <Icon name="back" size={15} />
        Explore
      </Link>

      <header className="coin-head">
        <CoinArt coin={t} size={64} />
        <div className="coin-title">
          <div className="coin-name">
            <h1>{t.name}</h1>
            <span className="num muted">${t.symbol}</span>
            <StatusBadge token={t} />
          </div>
          <div className="coin-meta">
            <Addr label="Coin" value={t.address} />
            <Addr label="Creator" value={t.creator} />
            <span className="muted">
              <Icon name="clock" size={13} /> {ago(t.createdAt)} old
            </span>
          </div>
        </div>
        <div className="coin-price">
          <strong className="num">{price(t.priceE18)}</strong>
          <span>
            <Change value={t.change24h} /> <span className="muted">24h</span>
          </span>
        </div>
        <div className="coin-actions">
          <Star address={t.address} />
          <button type="button" className="icon-btn" aria-label="Copy link to this coin" onClick={share}>
            <Icon name={shared ? 'check' : 'share'} size={16} />
          </button>
        </div>
      </header>

      <dl className="strip coin-strip">
        <div>
          <dt>Market cap</dt>
          <dd className="num">{mcap(t.priceE18)}</dd>
        </div>
        <div>
          <dt>24h volume</dt>
          <dd className="num">{usdShort(t.volume24h)}</dd>
        </div>
        <div>
          <dt>Holders</dt>
          <dd className="num">{t.holders ?? '—'}</dd>
        </div>
        <div>
          <dt>Creator fees</dt>

          <dd className="num">{usd(t.creatorEarned)}</dd>
        </div>
        <div>
          <dt>Reserve interest</dt>
          {/* Direct coins have no curve, so no reserve earning interest. */}
          <dd className="num">{t.mode === 'DIRECT' ? 'None' : usd(t.yieldHarvested)}</dd>
        </div>
        <div>
          <dt>Trades</dt>
          <dd className="num">{t.trades.toLocaleString('en-US')}</dd>
        </div>
      </dl>

      <div className="coin-grid">
        <div className="coin-main">
          <CrownCard token={t} part={part} />
          <PriceChart trades={trades} />
          <section className="panel coin-tabs">
            <div className="panel-head">
              <div className="tabs" role="tablist" aria-label="Coin details">
                {(
                  [
                    ['trades', 'Trades'],
                    ['holders', 'Holders'],
                    ['about', 'About'],
                  ] as const
                ).map(([k, label]) => (
                  <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {tab === 'trades' && <TradesTable trades={trades} symbol={t.symbol} />}
            {tab === 'holders' && <HoldersTable token={t} />}
            {tab === 'about' && <About token={t} />}
          </section>
        </div>

        <aside className="coin-side">
          <section className="panel trade-panel">{t.status === 'MIGRATED' ? <V4Trade token={t} /> : <CurveTrade token={t} />}</section>
          <Position token={t} />
          {t.status === 'MIGRATED' && (
            <div id="stake">
              <Stake token={t} />
            </div>
          )}
          <FeeSplit token={t} />
          {t.mode !== 'DIRECT' && <Reserve token={t} />}
        </aside>
      </div>
    </div>
  );
}
