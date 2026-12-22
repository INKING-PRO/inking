'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useLive, useNow } from '@/lib/live';
import { usd } from '@/lib/format';
import { SAMPLE } from '@/lib/net';
import { SAMPLE_APY } from '@/lib/sample';
import { InkBg } from './brand/InkBg';
import { BrandLogo } from './Logos';
import { Icon } from './Icons';

const SLIDES = [
  {
    key: 'launch',
    eyebrow: 'Launchpad on Ink',
    title: 'Launch a coin. Get paid on every trade.',
    text: 'Every buy and sell pays 3% in USDC. Half of it goes to you, from the very first trade.',
    cta: ['/launch', 'Launch a coin'],
    alt: ['/docs', 'How it works'],
  },
  {
    key: 'stake',
    eyebrow: 'Stake',
    title: 'Stake coins. Earn on every swap.',
    text: 'Crowned coins and Direct coins trade on Uniswap. 0.5% of every swap goes to their stakers in USDC. No lock: unstake any time.',
    cta: ['/stake', 'Start staking'],
    alt: ['/docs#staking', 'How staking works'],
  },
  {
    key: 'reserve',
    eyebrow: 'Reserve',
    title: 'The reserve earns while it waits.',
    text: "The USDC behind every curve earns interest in Tydro, shared with the coin's future liquidity, its creator and INKING.",
    cta: ['/reserve', 'Open the reserve'],
    alt: ['/docs#reserve', 'Where interest goes'],
  },
] as const;

/** The crown: solid white with purple pearls on its band, as in the chosen banner (option A). */
function BigCrown() {
  return (
    <svg className="bn-crown" viewBox="0 0 128 100" aria-hidden="true">
      <path d="M14 70 6 24 38 50 64 14 90 50 122 24 114 70Z" fill="#fff" />
      <rect x="12" y="76" width="104" height="16" rx="4" fill="#fff" />
      <circle cx="6" cy="19" r="6" fill="#fff" />
      <circle cx="64" cy="8" r="7" fill="#fff" />
      <circle cx="122" cy="19" r="6" fill="#fff" />
      <g fill="#5b2bd9" opacity="0.8">
        {[24, 44, 64, 84, 104].map((x) => (
          <circle key={x} cx={x} cy="84" r="2.6" />
        ))}
      </g>
    </svg>
  );
}

function LaunchArt() {
  return (
    <>
      <BigCrown />
      <span className="bn-fee f0">
        <BrandLogo name="usdc" size={16} decorative />
        +$1.50 to the creator
      </span>
      <span className="bn-fee f1">
        <BrandLogo name="usdc" size={16} decorative />
        +$0.75 to the creator
      </span>
      <span className="bn-fee f2">
        <BrandLogo name="ink" size={16} decorative />
        3% on every trade, on Ink
      </span>
    </>
  );
}

function StakeArt() {
  return (
    <>
      <svg className="bn-stack" viewBox="0 0 220 210" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((i) => {
          const y = 168 - i * 26;
          return (
            <g key={i} className={`bn-disc d${i}`}>
              <path d={`M20 ${y}v14a90 24 0 0 0 180 0v-14`} fill="#3a1a9a" stroke="#c9b6ff" strokeWidth="1" />
              {Array.from({ length: 18 }, (_, k) => (
                <path key={k} d={`M${26 + k * 10} ${y + 8}v14`} stroke="#c9b6ff" strokeWidth="0.6" opacity="0.5" />
              ))}
              <ellipse cx="110" cy={y} rx="90" ry="24" fill={i === 4 ? '#fff' : '#6b3df0'} stroke="#e4dbff" strokeWidth="1.2" />
              <ellipse cx="110" cy={y} rx="70" ry="17" fill="none" stroke={i === 4 ? '#5b2bd9' : '#c9b6ff'} strokeWidth="0.7" strokeDasharray="2 3" />
            </g>
          );
        })}
        <g transform="translate(82 30) scale(0.44)" className="bn-stack-crown">
          <path d="M14 70 6 24 38 50 64 14 90 50 122 24 114 70Z" fill="#5b2bd9" />
          <rect x="12" y="76" width="104" height="16" rx="4" fill="#5b2bd9" />
          <circle cx="6" cy="19" r="6" fill="#5b2bd9" />
          <circle cx="64" cy="8" r="7" fill="#5b2bd9" />
          <circle cx="122" cy="19" r="6" fill="#5b2bd9" />
        </g>
      </svg>
      <span className="bn-fee f0">
        <BrandLogo name="uniswap" size={16} decorative />
        0.5% of every swap
      </span>
      <span className="bn-fee f1">
        <BrandLogo name="usdc" size={16} decorative />
        Paid in USDC
      </span>
      <span className="bn-fee f2">Unstake any time</span>
    </>
  );
}

function ReserveArt() {
  const { stats, market } = useLive();
  const now = useNow(100);
  // Live: no made-up rate. Until Tydro's real rate loads, the card shows the harvested total without counting.
  const apy = market.apy ?? (SAMPLE ? SAMPLE_APY : undefined);
  const base = Number(stats?.yieldHarvested ?? 0) / 1e6;
  const perSec = apy === undefined ? 0 : ((Number(stats?.reserve ?? 0) / 1e6) * 0.9 * apy) / 31_536_000;
  const [t0] = useState(() => Date.now());
  const earned = base + (perSec * (now - t0)) / 1000;
  return (
    <>
      <div className="bn-card">
        <span className="bn-card-top">
          <BrandLogo name="tydro" size={28} decorative />
          <span>
            <b>Tydro</b>
            <small>USDC lending on Ink</small>
          </span>
        </span>
        <span className="bn-card-label">Interest earned by INKING reserves</span>
        <strong className="num">{usd(BigInt(Math.round(earned * 1e6)), 4)}</strong>
        {apy !== undefined && (
          <small className="bn-card-rate">
            <i aria-hidden="true" /> {(apy * 100).toFixed(2)}% a year · estimated
          </small>
        )}
      </div>
      <span className="bn-fee f0">70% to Uniswap liquidity</span>
      <span className="bn-fee f1">20% to creators</span>
      <span className="bn-fee f2">10% to INKING</span>

    </>
  );
}

const ART = { launch: LaunchArt, stake: StakeArt, reserve: ReserveArt } as const;

/** The home banner: three slides drawn in code. Turns on its own; the button stops it. */
export function Banner() {
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) setPlaying(false);
  }, []);

  const next = () => setI((v) => (v + 1) % SLIDES.length);

  return (
    <section className="banner" aria-roledescription="carousel" aria-label="INKING">
      <InkBg />
      <div className="bn-art-wrap" aria-hidden="true">
        {SLIDES.map((s, k) => {
          const Art = ART[s.key];
          return (
            <div key={s.key} className="bn-art" data-on={k === i || undefined} data-kind={s.key}>
              {k === i && <Art />}
            </div>
          );
        })}
      </div>

      <div className="bn-copy">
        {SLIDES.map((s, k) => (
          <div key={s.key} className="bn-slide" data-on={k === i || undefined} aria-hidden={k !== i} role="group" aria-roledescription="slide">
            <span className="bn-eyebrow">{s.eyebrow}</span>
            <h1>{s.title}</h1>
            <p>{s.text}</p>
            <div className="bn-cta">
              <Link href={s.cta[0]} className="btn lg bn-main" tabIndex={k === i ? undefined : -1}>
                {s.cta[1]}
                <Icon name="arrow" size={16} />
              </Link>
              <Link href={s.alt[0]} className="btn lg bn-alt" tabIndex={k === i ? undefined : -1}>
                {s.alt[1]}
              </Link>
            </div>
          </div>
        ))}
        <div className="bn-dots" data-playing={playing || undefined}>
          {SLIDES.map((s, k) => (
            <button key={s.key} type="button" aria-label={`Show ${s.eyebrow}`} aria-current={k === i || undefined} onClick={() => setI(k)}>
              {k === i && <i onAnimationEnd={next} />}
            </button>
          ))}
        </div>
      </div>

      <button type="button" className="bn-pause" aria-label={playing ? 'Pause the banner' : 'Play the banner'} onClick={() => setPlaying((v) => !v)}>
        <Icon name={playing ? 'pause' : 'play'} size={14} />
      </button>
    </section>
  );
}
