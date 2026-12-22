/**
 * GET /api/ink-market?kind=trending|new|top
 * Other coins trading on Ink (not launched on INKING), from GeckoTerminal's public API.
 * Cached here for 60 seconds per list so visitors never hit GeckoTerminal's rate limit.
 */

type Kind = 'trending' | 'new' | 'top';

const PATHS: Record<Kind, string> = {
  trending: 'networks/ink/trending_pools',
  new: 'networks/ink/new_pools',
  top: 'networks/ink/pools?sort=h24_volume_usd_desc',
};

export type InkPool = {
  pool: string;
  name: string;
  symbol: string;
  token: string;
  image: string | null;
  dex: string;
  priceUsd: number | null;
  change24h: number | null;
  volume24h: number | null;
  /** Circulating market cap as GeckoTerminal reports it; null when it does not know it (often, for small coins). */
  marketCap: number | null;
  /** Fully diluted value: price x total supply. Never used in place of marketCap. */
  fdv: number | null;
  createdAt: string | null;
  url: string;
};

type GtPool = {
  attributes: {
    address: string;
    name: string;
    base_token_price_usd: string | null;
    fdv_usd: string | null;
    market_cap_usd: string | null;
    volume_usd: { h24: string | null };
    price_change_percentage: { h24: string | null };
    pool_created_at: string | null;
  };
  relationships: { base_token: { data: { id: string } }; dex: { data: { id: string } } };
};
type GtToken = { id: string; attributes: { address: string; symbol: string; name: string; image_url: string | null } };

const cache = new Map<Kind, { at: number; data: InkPool[] }>();
const num = (v: string | null | undefined) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const DEX: Record<string, string> = {
  'uniswap-v4-ink': 'Uniswap v4',
  'uniswap-v3-ink': 'Uniswap v3',
  'uniswap-v2-ink': 'Uniswap v2',
  'aero-slipstream-ink': 'Velodrome',
  inkyswap: 'InkySwap',
  'reservoir-v3-ink': 'Reservoir',
  calamari: 'Calamari',
};

async function load(kind: Kind): Promise<InkPool[]> {
  const hit = cache.get(kind);
  if (hit && Date.now() - hit.at < 60_000) return hit.data;
  const sep = PATHS[kind].includes('?') ? '&' : '?';
  const r = await fetch(`https://api.geckoterminal.com/api/v2/${PATHS[kind]}${sep}include=base_token`, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!r.ok) {
    if (hit) return hit.data;
    throw new Error(`GeckoTerminal ${r.status}`);
  }
  const j = (await r.json()) as { data: GtPool[]; included?: GtToken[] };
  const tokens = new Map((j.included ?? []).map((t) => [t.id, t.attributes]));
  const data = j.data.slice(0, 20).map((p): InkPool => {
    const a = p.attributes;
    const t = tokens.get(p.relationships.base_token.data.id);
    const dexId = p.relationships.dex.data.id;
    const image = t?.image_url && t.image_url.startsWith('https://') && !t.image_url.includes('missing') ? t.image_url : null;
    return {
      pool: a.address,
      name: t?.name ?? a.name.split(' / ')[0] ?? a.name,
      symbol: t?.symbol ?? a.name.split(' / ')[0] ?? '',
      token: t?.address ?? '',
      image,
      dex: DEX[dexId] ?? dexId.replace(/-ink$/, '').replace(/-/g, ' '),
      priceUsd: num(a.base_token_price_usd),
      change24h: num(a.price_change_percentage.h24),
      volume24h: num(a.volume_usd.h24),
      marketCap: num(a.market_cap_usd),
      fdv: num(a.fdv_usd),
      createdAt: a.pool_created_at,
      url: `https://www.geckoterminal.com/ink/pools/${a.address}`,
    };
  });
  cache.set(kind, { at: Date.now(), data });
  return data;
}

export async function GET(request: Request) {
  const k = new URL(request.url).searchParams.get('kind');
  const kind: Kind = k === 'new' || k === 'top' ? k : 'trending';
  try {
    return Response.json(await load(kind), { headers: { 'Cache-Control': 'public, max-age=30' } });
  } catch {
    return Response.json({ error: 'Ink market data is not available right now.' }, { status: 502 });
  }
}
