import type { Holder, LeaderRow, Portfolio, ReserveInfo, SeriesPoint, StakePool, Stats, TapeTrade, TokenRow, TradeRow } from './api';
import { previewBuy, previewSell, priceAt, principalAt, reserves, taxOf } from './curve';
import { CURVE_SUPPLY, GRADUATION_QUOTE, TOTAL_SUPPLY, VIRTUAL_QUOTE_RESERVE, VIRTUAL_TOKEN_RESERVE } from './net';

/**
 * Sample data for the time before any contract is deployed. Every coin, address and trade here is made up;
 * the app says so on screen. Prices follow the real curve math, so the numbers behave like the real thing.
 */

type Seed = { name: string; symbol: string; sold: number; migrated?: boolean; ageH: number; trades: number; creator: number; about: string };

const SEEDS: Seed[] = [
  { name: 'Sepia', symbol: 'SEPIA', sold: 1, migrated: true, ageH: 190, trades: 240, creator: 1, about: 'The first coin crowned on INKING. Brown ink, old letters, long memory.' },
  { name: 'Regent', symbol: 'REGENT', sold: 1, migrated: true, ageH: 122, trades: 210, creator: 2, about: 'Rules while the king is away. Crowned on day five.' },
  { name: 'Quill', symbol: 'QUILL', sold: 0.93, ageH: 30, trades: 170, creator: 1, about: 'For everyone who still writes things down. Almost crowned.' },
  { name: 'Guilder', symbol: 'GUILD', sold: 0.78, ageH: 52, trades: 150, creator: 3, about: 'An old coin of the low countries, minted again on Ink.' },
  { name: 'Vellum', symbol: 'VELLUM', sold: 0.61, ageH: 19, trades: 120, creator: 4, about: 'Fine paper for fine people. Half way to the crown.' },
  { name: 'Signet', symbol: 'SIGNET', sold: 0.47, ageH: 11, trades: 96, creator: 1, about: 'A ring that seals the deal. Press it into wax and it is yours.' },
  { name: 'Ducat', symbol: 'DUCAT', sold: 0.36, ageH: 7, trades: 80, creator: 5, about: 'Gold coin of Venice, purple coin of Ink.' },
  { name: 'Inkwell', symbol: 'WELL', sold: 0.27, ageH: 5, trades: 64, creator: 6, about: 'Every pen goes back to the well.' },
  { name: 'Mintmark', symbol: 'MARK', sold: 0.18, ageH: 3, trades: 48, creator: 7, about: 'The tiny letter that tells you where a coin was struck.' },
  { name: 'Octavo', symbol: 'OCTAVO', sold: 0.11, ageH: 1.6, trades: 34, creator: 8, about: 'A book folded three times. A coin folded never.' },
  { name: 'Gravure', symbol: 'GRAV', sold: 0.06, ageH: 0.7, trades: 22, creator: 9, about: 'Printed from an engraved plate, fresh off the press.' },
  { name: 'Florin', symbol: 'FLORIN', sold: 0.02, ageH: 0.2, trades: 9, creator: 10, about: 'Launched minutes ago. The curve is still at its start.' },
];

const K = VIRTUAL_QUOTE_RESERVE * VIRTUAL_TOKEN_RESERVE;
const E18 = 10n ** 18n;
const DAY = 86_400;
/** Sample interest rate for the reserve, close to Tydro's real USDC rate on 2026-12-21 (1.66%). */
export const SAMPLE_APY = 0.0166;

/** Small seeded generator (mulberry32), so the sample looks the same on every load. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Addresses that are plainly not real: one byte repeated. */
const fake = (lead: string, i: number) => `0x${lead}${i.toString(16).padStart(2, '0').repeat(19)}` as `0x${string}`;
export const hex = (rnd: () => number, n: number) => Array.from({ length: n }, () => Math.floor(rnd() * 16).toString(16)).join('');

/** The wallet the creator, portfolio and staking screens show in sample mode. */
export const SAMPLE_CREATOR = fake('c0', 1);
const POOL_MANAGER = '0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32' as const;
const STAKING = fake('5a', 1);

type Built = { token: TokenRow; trades: TradeRow[]; claimable: bigint; staked: bigint; stakers: number; balances: Map<`0x${string}`, bigint> };

function build(seed: Seed, i: number, now: number): Built {
  const rnd = rng(0x1ced + i * 7919);
  const address = fake('10', i + 1);
  const traders = Array.from({ length: 28 }, () => `0x${hex(rnd, 40)}` as `0x${string}`);
  const age = Math.round(seed.ageH * 3600);
  const created = now - age;
  const curveEnd = seed.migrated ? created + Math.round(age * 0.38) : now - Math.round(20 + rnd() * 200);
  const nCurve = seed.migrated ? Math.round(seed.trades * 0.6) : seed.trades;
  const target = (CURVE_SUPPLY * BigInt(Math.round(seed.sold * 10_000))) / 10_000n;
  const targetN = Number(target / E18);
  const balances = new Map<`0x${string}`, bigint>();

  const trades: TradeRow[] = [];
  let volume = 0n;
  let taxTotal = 0n;
  const push = (venue: TradeRow['venue'], isBuy: boolean, quote: bigint, amount: bigint, tax: bigint, px: bigint, ts: number) => {
    volume += quote;
    taxTotal += tax;
    const trader = traders[Math.floor(rnd() * traders.length)]!;
    const had = balances.get(trader) ?? 0n;
    balances.set(trader, isBuy ? had + amount : had > amount ? had - amount : 0n);
    trades.push({
      id: `${address}-${trades.length}`,
      trader,
      venue,
      isBuy,
      quoteAmount: quote.toString(),
      tokenAmount: amount.toString(),
      tax: tax.toString(),
      priceE18: px.toString(),
      timestamp: String(ts),
      txHash: `0x${hex(rnd, 64)}`,
    });
  };

  // Curve phase: walk the sold amount toward the target along a noisy path, with real curve math per trade.
  let sold = 0n;
  let noise = 0;
  for (let k = 0; k < nCurve; k++) {
    const last = k === nCurve - 1;
    noise = noise * 0.82 + (rnd() - 0.5) * 0.05;
    const path = Math.pow((k + 1) / nCurve, 0.8) + noise;
    const want = last ? target : BigInt(Math.floor(Math.max(0, Math.min(1, path)) * targetN)) * E18;
    const ts = created + Math.round(((k + rnd() * 0.9) / nCurve) * (curveEnd - created));
    if (want > sold) {
      const { q, t } = reserves(sold);
      const left = t - (want - sold);
      const net = (K + left - 1n) / left - q;
      const [out, tax] = previewBuy(sold, (net * 10_000n) / 9_700n + 1n);
      if (out === 0n) continue;
      sold += out;
      push('CURVE', true, (net * 10_000n) / 9_700n + 1n, out, tax, priceAt(sold), ts);
    } else if (want < sold) {
      const amount = sold - want;
      const [out, tax] = previewSell(sold, amount);
      if (out === 0n) continue;
      sold -= amount;
      push('CURVE', false, out, amount, tax, priceAt(sold), ts);
    }
  }

  // Uniswap v4 phase for crowned coins: a gentle random walk from the curve's closing price.
  let px = priceAt(sold);
  if (seed.migrated) {
    sold = CURVE_SUPPLY;
    px = priceAt(sold);
    const n = seed.trades - nCurve;
    let p = Number(px);
    for (let k = 0; k < n; k++) {
      p *= 1 + (rnd() - 0.46) * 0.05;
      px = BigInt(Math.round(p));
      const quote = BigInt(Math.round((15 + rnd() ** 2 * 1400) * 1e6));
      const tax = taxOf(quote);
      const ts = curveEnd + Math.round(((k + rnd() * 0.9) / n) * (now - 40 - curveEnd));
      push('V4', rnd() < 0.55, quote, ((quote - tax) * 10n ** 30n) / px, tax, px, ts);
    }
  }

  const principal = seed.migrated ? GRADUATION_QUOTE : principalAt(sold);
  // Reserve interest at the sample rate on the average reserve while the coin sat on its curve.
  const curveHours = (curveEnd - created) / 3600;
  const yieldHarvested = BigInt(Math.round((Number(principal) / 2) * SAMPLE_APY * (curveHours / 8760)));
  const creatorEarned = taxTotal / 2n + yieldHarvested / 5n;

  // Price line over the last 24 hours (or since launch), 24 points.
  const from = Math.max(created, now - DAY);
  const spark: number[] = [];
  let j = 0;
  let lastPx = trades[0] ? Number(trades[0].priceE18) : Number(priceAt(0n));
  for (let s = 0; s < 24; s++) {
    const until = from + ((s + 1) / 24) * (now - from);
    while (j < trades.length && Number(trades[j]!.timestamp) <= until) lastPx = Number(trades[j++]!.priceE18);
    spark.push(lastPx / 1e18);
  }
  const before = trades.filter((t) => Number(t.timestamp) <= now - DAY).at(-1);
  const openPx = before ? Number(before.priceE18) : Number(priceAt(0n));
  const change24h = (Number(px) / openPx - 1) * 100;
  const volume24h = trades.filter((t) => Number(t.timestamp) > now - DAY).reduce((s, t) => s + BigInt(t.quoteAmount), 0n);

  const staked = seed.migrated ? BigInt(Math.round(40 + rnd() * 90)) * 1_000_000n * E18 : 0n;
  const holders = [...balances.values()].filter((b) => b > 0n).length + Math.round(seed.trades * 0.9);

  return {
    token: {
      address,
      curve: fake('cc', i + 1),
      creator: fake('c0', seed.creator),
      name: seed.name,
      symbol: seed.symbol,
      metadataUri: '',
      createdAt: String(created),
      status: seed.migrated ? 'MIGRATED' : 'BONDING',
      tokensSold: sold.toString(),
      principal: principal.toString(),
      priceE18: px.toString(),
      volume: volume.toString(),
      taxTotal: taxTotal.toString(),
      creatorEarned: creatorEarned.toString(),
      yieldHarvested: yieldHarvested.toString(),
      trades: trades.length,
      lastTradeAt: trades.at(-1)?.timestamp ?? String(created),
      poolId: seed.migrated ? `0x${hex(rnd, 64)}` : null,
      description: seed.about,
      website: `https://example.com/${seed.symbol.toLowerCase()}`,
      spark,
      change24h,
      volume24h: volume24h.toString(),
      holders,
    },
    trades,
    claimable: (creatorEarned * BigInt(Math.round(18 + rnd() * 50))) / 100n,
    staked,
    stakers: seed.migrated ? Math.round(30 + rnd() * 70) : 0,
    balances,
  };
}

let cache: { at: number; list: Built[] } | undefined;
const all = () => {
  if (!cache) {
    const now = Math.floor(Date.now() / 1000);
    cache = { at: now, list: SEEDS.map((s, i) => build(s, i, now)) };
  }
  return cache.list;
};
const nowOf = () => (all(), cache!.at);
const find = (address: string) => all().find((b) => b.token.address.toLowerCase() === address.toLowerCase());
const ref = (t: TokenRow) => ({ address: t.address, name: t.name, symbol: t.symbol, image: t.image });
const sum = <T,>(xs: T[], f: (x: T) => bigint) => xs.reduce((s, x) => s + f(x), 0n);

/** What the creator could claim right now (sample). */
export const sampleClaimable = (address: string) => find(address)?.claimable ?? 0n;
/** Total staked in the coin's pool (sample). */
export const sampleStaked = (address: string) => find(address)?.staked ?? 0n;
/** The sample coins, for the live tape. */
export const sampleTokens = () => all().map((b) => b.token);

/** Fee paid to stakers out of one trade's tax: the 0.5 of 3. */
const stakerCut = (t: TradeRow) => (t.venue === 'V4' ? BigInt(t.tax) / 6n : 0n);

/** Holdings of the sample wallet (tokens, 18 decimals). */
const MY_HOLDINGS: [string, number][] = [
  ['QUILL', 12_500_000],
  ['SEPIA', 8_200_000],
  ['DUCAT', 30_000_000],
  ['VELLUM', 4_000_000],
  ['REGENT', 3_100_000],
];
const MY_STAKES: [string, number, number][] = [
  ['SEPIA', 5_000_000, 12_400_000],
  ['REGENT', 2_000_000, 3_100_000],
];

/** Answers the same paths as the indexer API, from the sample set. */
export function sampleApi(path: string): unknown {
  const [route = '', qs = ''] = path.split('?');
  const q = new URLSearchParams(qs);
  const big = (v: string) => BigInt(v);
  const cmp = (a: bigint, b: bigint) => (a < b ? 1 : a > b ? -1 : 0);
  const now = nowOf();
  const rows = all().map((b) => b.token);

  if (route === '/stats') {
    const trades = all().flatMap((b) => b.trades);
    const stats: Stats = {
      tokens: rows.length,
      volume: sum(rows, (t) => big(t.volume)).toString(),
      creatorEarned: sum(rows, (t) => big(t.creatorEarned)).toString(),
      yieldHarvested: sum(rows, (t) => big(t.yieldHarvested)).toString(),
      stakerRewards: sum(trades, stakerCut).toString(),
      volume24h: sum(rows, (t) => big(t.volume24h ?? '0')).toString(),
      protocolFees: (sum(rows, (t) => big(t.taxTotal)) / 3n).toString(),
      crowned: rows.filter((t) => t.status !== 'BONDING').length,
      reserve: sum(
        rows.filter((t) => t.status === 'BONDING'),
        (t) => big(t.principal),
      ).toString(),
    };
    return stats;
  }

  if (route === '/tokens') {
    let list = [...rows];
    const status = q.get('status');
    const creator = q.get('creator')?.toLowerCase();
    if (status) list = list.filter((t) => t.status === status);
    if (creator) list = list.filter((t) => t.creator.toLowerCase() === creator);
    const sort = q.get('sort') ?? 'new';
    list.sort((a, b) =>
      sort === 'volume'
        ? cmp(big(a.volume24h ?? a.volume), big(b.volume24h ?? b.volume))
        : sort === 'progress'
          ? cmp(big(a.tokensSold), big(b.tokensSold))
          : sort === 'mcap'
            ? cmp(big(a.priceE18), big(b.priceE18))
            : cmp(big(a.createdAt), big(b.createdAt)),
    );
    return list.slice(0, Number(q.get('limit') ?? 60));
  }

  if (route === '/trades') {
    const list: TapeTrade[] = all()
      .flatMap((b) => b.trades.map((t) => ({ ...t, token: ref(b.token) })))
      .sort((a, b) => Number(b.timestamp) - Number(a.timestamp));
    return list.slice(0, Number(q.get('limit') ?? 40));
  }

  const holders = route.match(/^\/holders\/(0x[0-9a-fA-F]{40})$/);
  if (holders) {
    const b = find(holders[1]!);
    if (!b) throw new Error('not found');
    const t = b.token;
    const list: Holder[] = [...b.balances.entries()].filter(([, v]) => v > 0n).map(([address, v]) => ({ address, balance: v.toString(), share: 0 }));
    if (t.status === 'BONDING') list.push({ address: t.curve, balance: (TOTAL_SUPPLY - big(t.tokensSold)).toString(), share: 0, tag: 'curve' });
    else {
      list.push({ address: POOL_MANAGER, balance: (TOTAL_SUPPLY - CURVE_SUPPLY).toString(), share: 0, tag: 'pool' });
      list.push({ address: STAKING, balance: b.staked.toString(), share: 0, tag: 'staking' });
    }
    const creator = list.find((h) => h.address.toLowerCase() === t.creator.toLowerCase());
    if (creator) creator.tag = 'creator';
    for (const h of list) h.share = Number((big(h.balance) * 1_000_000n) / TOTAL_SUPPLY) / 10_000;
    return list.sort((x, y) => cmp(big(x.balance), big(y.balance))).slice(0, 25);
  }

  if (route === '/series') {
    const bucket = Number(q.get('bucket') ?? 21_600);
    const n = Number(q.get('n') ?? 32);
    const start = Math.floor(now / bucket) * bucket - (n - 1) * bucket;
    const out: SeriesPoint[] = Array.from({ length: n }, (_, k) => ({ t: start + k * bucket, volume: '0', trades: 0, launches: 0, creator: '0', protocol: '0', stakers: '0' }));
    const at = (ts: number) => out[Math.floor((ts - start) / bucket)];
    for (const b of all()) {
      const c = at(Number(b.token.createdAt));
      if (c) c.launches++;
      for (const t of b.trades) {
        const p = at(Number(t.timestamp));
        if (!p) continue;
        const tax = big(t.tax);
        p.volume = (big(p.volume) + big(t.quoteAmount)).toString();
        p.trades++;
        p.creator = (big(p.creator) + tax / 2n).toString();
        p.protocol = (big(p.protocol) + tax / 3n).toString();
        p.stakers = (big(p.stakers) + tax / 6n).toString();
      }
    }
    return out;
  }

  if (route === '/stakes') {
    const pools: StakePool[] = all()
      .filter((b) => b.token.status === 'MIGRATED')
      .map((b) => {
        const paidAll = sum(b.trades, stakerCut);
        const paid24h = sum(
          b.trades.filter((t) => Number(t.timestamp) > now - DAY),
          stakerCut,
        );
        const stakedUsd = (Number(b.staked / E18) * Number(b.token.priceE18)) / 1e18;
        const apr = stakedUsd > 0 ? ((Number(paid24h) / 1e6) * 365 * 100) / stakedUsd : 0;
        const mine = MY_STAKES.find(([s]) => s === b.token.symbol);
        return {
          token: b.token,
          staked: b.staked.toString(),
          stakers: b.stakers,
          paid24h: paid24h.toString(),
          paidAll: paidAll.toString(),
          apr,
          mine: mine ? (BigInt(mine[1]) * E18).toString() : '0',
          pending: mine ? String(mine[2]) : '0',
        };
      });
    return pools;
  }

  if (route === '/reserve') {
    const list = all().filter((b) => b.token.status === 'BONDING');
    const reserveRows = list.map((b) => {
      const p = big(b.token.principal);
      const buffer = p / 10n;
      return { token: b.token, principal: p.toString(), inTydro: (p - buffer).toString(), buffer: buffer.toString(), interest: b.token.yieldHarvested };
    });
    reserveRows.sort((x, y) => cmp(big(x.principal), big(y.principal)));
    const info: ReserveInfo = {
      apy: SAMPLE_APY,
      principal: sum(reserveRows, (r) => big(r.principal)).toString(),
      inTydro: sum(reserveRows, (r) => big(r.inTydro)).toString(),
      buffer: sum(reserveRows, (r) => big(r.buffer)).toString(),
      interest: sum(rows, (t) => big(t.yieldHarvested)).toString(),
      rows: reserveRows,
    };
    return info;
  }

  if (route === '/leaderboard') {
    const kind = q.get('kind') ?? 'creators';
    const since = q.get('period') === '24h' ? now - DAY : q.get('period') === '7d' ? now - 7 * DAY : 0;
    const map = new Map<`0x${string}`, LeaderRow & { best: bigint }>();
    const row = (a: `0x${string}`) => {
      let r = map.get(a);
      if (!r) map.set(a, (r = { address: a, volume: '0', earned: '0', coins: 0, trades: 0, best: -1n }));
      return r;
    };
    for (const b of all()) {
      if (kind === 'creators') {
        const r = row(b.token.creator);
        const tr = b.trades.filter((t) => Number(t.timestamp) > since);
        const vol = sum(tr, (t) => big(t.quoteAmount));
        r.coins++;
        r.trades += tr.length;
        r.volume = (big(r.volume) + vol).toString();
        r.earned = (big(r.earned) + (since ? sum(tr, (t) => big(t.tax)) / 2n : big(b.token.creatorEarned))).toString();
        if (vol > r.best) {
          r.best = vol;
          r.top = ref(b.token);
        }
      } else {
        for (const t of b.trades) {
          if (Number(t.timestamp) <= since) continue;
          const r = row(t.trader);
          r.trades++;
          r.volume = (big(r.volume) + big(t.quoteAmount)).toString();
          if (big(t.quoteAmount) > r.best) {
            r.best = big(t.quoteAmount);
            r.top = ref(b.token);
          }
        }
      }
    }
    const list = [...map.values()].map(({ best: _best, ...r }) => r as LeaderRow);
    return list.sort((x, y) => (kind === 'creators' ? cmp(big(x.earned), big(y.earned)) : cmp(big(x.volume), big(y.volume)))).slice(0, 50);
  }

  if (route.startsWith('/portfolio/')) {
    const bySymbol = (s: string) => rows.find((t) => t.symbol === s)!;
    const p: Portfolio = {
      holdings: MY_HOLDINGS.map(([s, n]) => ({ token: bySymbol(s), balance: (BigInt(n) * E18).toString() })),
      staking: MY_STAKES.map(([s, n, pending]) => ({ token: bySymbol(s), staked: (BigInt(n) * E18).toString(), pending: String(pending) })),
      launched: rows.filter((t) => t.creator.toLowerCase() === SAMPLE_CREATOR.toLowerCase()),
    };
    return p;
  }

  const one = route.match(/^\/tokens\/(0x[0-9a-fA-F]{40})$/);
  const hit = one && find(one[1]!);
  if (hit) return { token: hit.token, trades: hit.trades.slice(-200) };

  throw new Error('not found');
}
