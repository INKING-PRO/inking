import { API, SAMPLE } from './net';
import { enrich } from './meta';
import { sampleApi } from './sample';

/** Rows from the indexer (bigints arrive as strings). */
export type TokenRow = {
  address: `0x${string}`;
  curve: `0x${string}`;
  creator: `0x${string}`;
  name: string;
  symbol: string;
  metadataUri: string;
  createdAt: string;
  status: 'BONDING' | 'GRADUATED' | 'MIGRATED';
  tokensSold: string;
  principal: string;
  priceE18: string;
  volume: string;
  taxTotal: string;
  creatorEarned: string;
  yieldHarvested: string;
  trades: number;
  lastTradeAt: string;
  poolId: `0x${string}` | null;
  /** CURVE = bonding curve first (crowned at its target, $50,000 by default); DIRECT = launched straight into a Uniswap v4 pool. */
  mode?: 'CURVE' | 'DIRECT';
  /**
   * USDC units. CURVE: the curve's virtual USDC reserve, which fixes its crown target (see `thresholdOf` in amount.ts).
   * DIRECT: the opening market cap. Always served by the indexer; only the sample set leaves it out.
   */
  virtualQuote?: string;
  /** Extras the sample set fills in. The indexer does not serve them yet, so every screen copes without them. */
  description?: string;
  image?: string;
  website?: string;
  x?: string;
  telegram?: string;
  spark?: number[];
  change24h?: number;
  volume24h?: string;
  holders?: number;
};

export type TradeRow = {
  id: string;
  trader: `0x${string}`;
  venue: 'CURVE' | 'V4';
  isBuy: boolean;
  quoteAmount: string;
  tokenAmount: string;
  tax: string;
  priceE18: string;
  timestamp: string;
  txHash: `0x${string}`;
};

export type CoinRef = Pick<TokenRow, 'address' | 'name' | 'symbol' | 'image'> & { metadataUri?: string };

/** A trade with the coin it belongs to, for the live tape. */
export type TapeTrade = TradeRow & { token: CoinRef };

export type Holder = { address: `0x${string}`; balance: string; share: number; tag?: 'creator' | 'curve' | 'launcher' | 'pool' | 'staking' | 'burned' };

/** One time bucket of protocol activity. Fees are USDC units. */
export type SeriesPoint = { t: number; volume: string; trades: number; launches: number; creator: string; protocol: string; stakers: string };

export type StakePool = { token: TokenRow; staked: string; stakers: number; paid24h: string; paidAll: string; apr: number; mine: string; pending: string };

export type ReserveRow = { token: TokenRow; principal: string; inTydro: string; buffer: string; interest: string };
export type ReserveInfo = { apy: number; principal: string; inTydro: string; buffer: string; interest: string; rows: ReserveRow[] };

export type LeaderRow = { address: `0x${string}`; volume: string; earned: string; coins: number; trades: number; top?: CoinRef };

export type Portfolio = {
  holdings: { token: TokenRow; balance: string }[];
  staking: { token: TokenRow; staked: string; pending: string }[];
  launched: TokenRow[];
};

export type Stats = {
  tokens: number;
  volume: string;
  creatorEarned: string;
  yieldHarvested: string;
  stakerRewards: string;
  volume24h?: string;
  protocolFees?: string;
  crowned?: number;
  direct?: number;
  reserve?: string;
  /** INKING's 1% of every trade. */
  protocolTax?: string;
  /** INKING's 2% of the USDC raised, taken at each crown. */
  migrationFees?: string;
  /** INKING's 10% of reserve interest. */
  protocolYield?: string;
  /** Creator fees already claimed. */
  creatorClaimed?: string;
};

export async function api<T>(path: string): Promise<T> {
  if (SAMPLE) return sampleApi(path) as T;
  const r = await fetch(`${API}${path}`, { cache: 'no-store' });
  if (!r.ok) throw new Error(r.status === 404 ? 'not found' : `load failed (${r.status})`);
  // Pictures, descriptions and links live on our metadata server, not in the indexer.
  return enrich((await r.json()) as T);
}

/** One server-side coin list: sorted, filtered and searched by the API, paged with limit (at most 200) and offset. */
export type TokenSort = 'new' | 'mcap' | 'volume' | 'progress';
export type TokenQuery = {
  sort?: TokenSort;
  status?: TokenRow['status'];
  mode?: 'CURVE' | 'DIRECT';
  /** Name or ticker search, or an exact address. */
  q?: string;
  creator?: string;
  limit?: number;
  offset?: number;
};

export function tokensPath(query: TokenQuery): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') p.set(k, String(v));
  const qs = p.toString();
  return qs ? `/tokens?${qs}` : '/tokens';
}

/** The exact filters (status, mode, creator), checked here too: they cost nothing and keep a list right if the API ignores one. */
export function matchesQuery(t: TokenRow, query: TokenQuery): boolean {
  if (query.status && t.status !== query.status) return false;
  if (query.mode && (t.mode ?? 'CURVE') !== query.mode) return false;
  if (query.creator && t.creator.toLowerCase() !== query.creator.toLowerCase()) return false;
  return true;
}

const big = (v: string | undefined) => BigInt(v ?? '0');
const desc = (a: bigint, b: bigint) => (a < b ? 1 : a > b ? -1 : 0);

/** Coins for one list. Sample mode has no server, so the small built-in set is searched, sorted and paged here. */
export async function tokenList(query: TokenQuery): Promise<TokenRow[]> {
  if (!SAMPLE) return (await api<TokenRow[]>(tokensPath(query))).filter((t) => matchesQuery(t, query));
  const s = query.q?.trim().toLowerCase();
  const sort = query.sort ?? 'new';
  const rows = (sampleApi('/tokens?limit=200') as TokenRow[])
    .filter((t) => matchesQuery(t, query))
    .filter((t) => !s || t.name.toLowerCase().includes(s) || t.symbol.toLowerCase().includes(s) || t.address.toLowerCase() === s)
    .sort((a, b) =>
      sort === 'mcap'
        ? desc(big(a.priceE18), big(b.priceE18))
        : sort === 'volume'
          ? desc(big(a.volume24h ?? a.volume), big(b.volume24h ?? b.volume))
          : sort === 'progress'
            ? desc(big(a.tokensSold), big(b.tokensSold))
            : desc(big(a.createdAt), big(b.createdAt)),
    );
  const from = query.offset ?? 0;
  return rows.slice(from, from + (query.limit ?? 50));
}
