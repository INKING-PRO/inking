import { Hono } from 'hono';
import {
  and,
  asc,
  count,
  decodeCheckpoint,
  desc,
  eq,
  graphql,
  gt,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  ne,
  notInArray,
  or,
  replaceBigInts,
  sql,
  sum,
  type PgColumn,
} from 'ponder';
import { db, publicClients } from 'ponder:api';
import schema from 'ponder:schema';
import { getDeployment, hookStacks, krakCurveAbi, krakFlexStakeAbi, rayToApy, stackOf, tydroReserveAbi, type KrakNetworkName } from '@krakink/shared';

/**
 * Read API for the web. Shapes match apps/web/src/lib/api.ts (bigints as strings).
 * Totals are summed in SQL; only the rows a response shows are loaded.
 */

const app = new Hono();
const json = <T>(v: T) => replaceBigInts(v, (x) => x.toString());
const network = (process.env.KRAK_NETWORK || 'fork') as KrakNetworkName;
const d = getDeployment(network);
const client = publicClients.krak;

const DAY = 86_400n;
const E18 = 10n ** 18n;
const SUPPLY = 1_000_000_000n * E18;
const POOL_MANAGER = d.poolManager.toLowerCase();
const BURN = '0x000000000000000000000000000000000000dead';
/** Contracts that hold coins but are nobody's to sell (each coin's own curve is left out as well). */
const STAKES = hookStacks(d).map((s) => s.stake.toLowerCase());
const CONTRACTS = [BURN, POOL_MANAGER, d.migrator, d.directLauncher, d.direct2?.directLauncher, ...hookStacks(d).flatMap((s) => [s.hook, s.stake])]
  .filter((a): a is `0x${string}` => !!a)
  .map((a) => a.toLowerCase() as `0x${string}`);
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

type Token = typeof schema.token.$inferSelect;
type Trade = typeof schema.trade.$inferSelect;

/** SUM of a uint256 column as an exact bigint (numeric comes back as text, never as a float). */
const total = (col: PgColumn) => sql<string>`coalesce(sum(${col}), 0)::text`.mapWith(BigInt);
/** Per-trade fee split as KrakTax.split rounds it: creator tax / 2, protocol tax / 3, stakers the rest. */
const creatorPart = (tax: PgColumn) => sql<string>`coalesce(sum(div(${tax}, 2)), 0)::text`.mapWith(BigInt);
const protocolPart = (tax: PgColumn) => sql<string>`coalesce(sum(div(${tax}, 3)), 0)::text`.mapWith(BigInt);
const stakerPart = (tax: PgColumn) => sql<string>`coalesce(sum(${tax} - div(${tax}, 2) - div(${tax}, 3)), 0)::text`.mapWith(BigInt);

/**
 * Hot read endpoints: identical GETs (same full URL) within 3 s share one response, and identical requests that
 * arrive while it is being built wait for it instead of querying again. The web polls these every few seconds.
 */
const CACHE_MS = 3_000;
const CACHE_MAX = 1_000;
const CACHED = new Set(['tokens', 'stats', 'trades', 'stakes', 'reserve', 'series', 'leaderboard']);
type Cached = { at: number; body: string; type: string };
const cache = new Map<string, Cached>();
const building = new Map<string, Promise<Cached | null>>();
const send = (r: Cached) => new Response(r.body, { headers: { 'Content-Type': r.type } });

app.use('*', async (c, next) => {
  if (c.req.method !== 'GET' || !CACHED.has(c.req.path.split('/')[1] ?? '')) return next();
  const key = c.req.url;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return send(hit);
  const pending = building.get(key);
  if (pending) {
    const r = await pending;
    if (r) return send(r);
    return next();
  }
  let done: (r: Cached | null) => void = () => {};
  building.set(key, new Promise((resolve) => (done = resolve)));
  let out: Cached | null = null;
  try {
    await next();
    if (c.res.status === 200) {
      out = { at: Date.now(), body: await c.res.clone().text(), type: c.res.headers.get('Content-Type') ?? 'application/json' };
      if (cache.size >= CACHE_MAX) {
        // Drop expired entries first, then the oldest, so random query strings cannot grow memory.
        for (const [k, v] of cache) if (Date.now() - v.at >= CACHE_MS) cache.delete(k);
        for (const k of cache.keys()) {
          if (cache.size < CACHE_MAX) break;
          cache.delete(k);
        }
      }
      cache.set(key, out);
    }
  } finally {
    building.delete(key);
    done(out);
  }
});

app.use('/graphql', graphql({ db, schema }));

/**
 * Chain time, not wall time (the local fork can be moved forward in tests): the timestamp of the latest block the
 * indexer has processed, from Ponder's own checkpoint table. The RPC is asked only when that table cannot be read.
 */
async function chainNow(): Promise<bigint> {
  try {
    const r = (await (db as unknown as { execute: (q: ReturnType<typeof sql>) => Promise<{ rows: { latest_checkpoint: string }[] }> }).execute(
      sql`SELECT latest_checkpoint FROM _ponder_checkpoint`,
    )) ?? { rows: [] };
    let now = 0n;
    for (const row of r.rows) {
      const ts = decodeCheckpoint(row.latest_checkpoint).blockTimestamp;
      if (ts > now) now = ts;
    }
    if (now > 0n) return now;
  } catch {
    // fall through to the RPC
  }
  return (await client.getBlock()).timestamp;
}

/**
 * Holders per coin: wallets with a balance, plus wallets whose coins are all staked (the staking contract holds
 * those, so they have no balance of their own). Contracts, the burn address and each coin's curve are left out.
 */
async function holderCounts(ids: `0x${string}`[]) {
  const b = schema.balance;
  const s = schema.stakePosition;
  const t = schema.token;
  const held = await db
    .select({ token: b.token, n: count() })
    .from(b)
    .innerJoin(t, eq(t.address, b.token))
    .where(and(inArray(b.token, ids), gt(b.amount, 0n), notInArray(b.holder, CONTRACTS), ne(b.holder, t.curve)))
    .groupBy(b.token);
  const stakedOnly = await db
    .select({ token: s.token, n: count() })
    .from(s)
    .leftJoin(b, and(eq(b.token, s.token), eq(b.holder, s.user)))
    .where(and(inArray(s.token, ids), gt(s.amount, 0n), notInArray(s.user, CONTRACTS), or(isNull(b.amount), lte(b.amount, 0n))))
    .groupBy(s.token);
  const out = new Map<string, number>();
  for (const r of [...held, ...stakedOnly]) out.set(r.token, (out.get(r.token) ?? 0) + r.n);
  return out;
}

/** Adds spark (24 points), change24h, volume24h and holders to each token. A fixed number of queries for any number of tokens. */
async function decorate(rows: Token[]) {
  if (rows.length === 0) return [];
  const now = await chainNow();
  const since = now - DAY;
  const ids = rows.map((r) => r.address);
  const tr = schema.trade;
  const recent = await db
    .select()
    .from(tr)
    .where(and(inArray(tr.token, ids), gt(tr.timestamp, since)))
    .orderBy(asc(tr.timestamp), asc(tr.id));
  // Price at the start of the window: each coin's last trade before it, all coins in one query.
  const before = await db
    .selectDistinctOn([tr.token], { token: tr.token, priceE18: tr.priceE18 })
    .from(tr)
    .where(and(inArray(tr.token, ids), lte(tr.timestamp, since)))
    .orderBy(tr.token, desc(tr.timestamp), desc(tr.id));
  const holders = await holderCounts(ids);
  const openOf = new Map(before.map((x) => [x.token, x.priceE18]));
  const tradesOf = new Map<string, Trade[]>();
  for (const x of recent) {
    const list = tradesOf.get(x.token);
    if (list) list.push(x);
    else tradesOf.set(x.token, [x]);
  }
  return rows.map((t) => {
    const mine = tradesOf.get(t.address) ?? [];
    // No trade before the window: the coin's launch price (curve's first price, or the Direct pool's opening price).
    const open = openOf.get(t.address) ?? t.startPriceE18;
    const from = t.createdAt > since ? t.createdAt : since;
    const spark: number[] = [];
    let last = Number(open);
    let j = 0;
    for (let s = 1n; s <= 24n; s++) {
      const until = from + ((now - from) * s) / 24n;
      while (j < mine.length && mine[j]!.timestamp <= until) last = Number(mine[j++]!.priceE18);
      spark.push(last / 1e18);
    }
    return {
      ...t,
      spark,
      change24h: open > 0n ? (Number(t.priceE18) / Number(open) - 1) * 100 : 0,
      volume24h: mine.reduce((s, x) => s + x.quoteAmount, 0n),
      holders: holders.get(t.address) ?? 0,
    };
  });
}

/**
 * GET /tokens?sort=new|mcap|volume|progress&status=BONDING[,GRADUATED,…]&mode=CURVE|DIRECT&creator=0x…&q=…&limit=50&offset=0
 * q: part of the name or ticker (any case), or a coin's exact address. limit is at most 200; page with offset.
 */
app.get('/tokens', async (c) => {
  const t = schema.token;
  const sort = c.req.query('sort') ?? 'new';
  const status = c.req.query('status')?.toUpperCase().split(',').filter(Boolean);
  const mode = c.req.query('mode')?.toUpperCase();
  const creator = c.req.query('creator')?.toLowerCase() as `0x${string}` | undefined;
  const q = c.req.query('q')?.trim().slice(0, 64);
  const limit = Math.min(Math.max(Math.floor(Number(c.req.query('limit') ?? 50)) || 50, 1), 200);
  const offset = Math.min(Math.max(Math.floor(Number(c.req.query('offset') ?? 0)) || 0, 0), 1_000_000);
  const like = q ? `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : '';
  const where = and(
    status?.length ? inArray(t.status, status) : undefined,
    mode ? eq(t.mode, mode) : undefined,
    creator ? eq(t.creator, creator) : undefined,
    !q ? undefined : ADDRESS_RE.test(q) ? eq(t.address, q.toLowerCase() as `0x${string}`) : or(ilike(t.name, like), ilike(t.symbol, like)),
  );
  // A second key keeps pages stable when the first one ties.
  const order =
    sort === 'volume'
      ? [desc(t.volume), desc(t.createdAt)]
      : sort === 'progress'
        ? [desc(t.tokensSold), desc(t.createdAt)]
        : sort === 'mcap'
          ? [desc(t.priceE18), desc(t.createdAt)]
          : [desc(t.createdAt), desc(t.address)];
  const rows = await db
    .select()
    .from(t)
    .where(where)
    .orderBy(...order)
    .limit(limit)
    .offset(offset);
  return c.json(json(await decorate(rows)));
});

/** GET /tokens/:address -> token + last 200 trades (oldest first, for charts). */
app.get('/tokens/:address', async (c) => {
  const address = c.req.param('address').toLowerCase() as `0x${string}`;
  const [row] = await db.select().from(schema.token).where(eq(schema.token.address, address)).limit(1);
  if (!row) return c.json({ error: 'not found' }, 404);
  const trades = await db
    .select()
    .from(schema.trade)
    .where(eq(schema.trade.token, address))
    .orderBy(desc(schema.trade.timestamp), desc(schema.trade.id))
    .limit(200);
  const [token] = await decorate([row]);
  return c.json(json({ token, trades: trades.reverse() }));
});

/**
 * GET /stats -> platform totals.
 * protocolFees = 1% tax share + 2% migration fees + 10% of harvested interest (also given apart as protocolTax,
 * migrationFees, protocolYield). creatorClaimed = creator fees actually paid out, next to creatorEarned.
 */
app.get('/stats', async (c) => {
  const t = schema.token;
  const [row] = await db.select().from(schema.stats).where(eq(schema.stats.id, 'all')).limit(1);
  const now = await chainNow();
  const [coins] = await db
    .select({
      crowned: sql<number>`count(*) filter (where ${t.mode} = 'CURVE' and ${t.status} <> 'BONDING')`.mapWith(Number),
      direct: sql<number>`count(*) filter (where ${t.mode} = 'DIRECT')`.mapWith(Number),
      // USDC still behind a curve: bonding, or crowned but not moved to its pool yet.
      reserve: sql<string>`coalesce(sum(${t.principal}) filter (where ${t.status} in ('BONDING', 'GRADUATED')), 0)::text`.mapWith(BigInt),
    })
    .from(t);
  const [day] = await db.select({ volume: total(schema.trade.quoteAmount) }).from(schema.trade).where(gt(schema.trade.timestamp, now - DAY));
  const [paid] = await db
    .select({ amount: total(schema.claim.amount) })
    .from(schema.claim)
    .where(inArray(schema.claim.kind, ['CREATOR_CURVE', 'CREATOR_V4']));
  const base = row ?? {
    id: 'all',
    tokens: 0,
    volume: 0n,
    creatorEarned: 0n,
    yieldHarvested: 0n,
    stakerRewards: 0n,
    protocolTax: 0n,
    migrationFees: 0n,
    protocolYield: 0n,
  };
  return c.json(
    json({
      ...base,
      volume24h: day?.volume ?? 0n,
      protocolFees: base.protocolTax + base.migrationFees + base.protocolYield,
      creatorClaimed: paid?.amount ?? 0n,
      crowned: coins?.crowned ?? 0,
      direct: coins?.direct ?? 0,
      reserve: coins?.reserve ?? 0n,
    }),
  );
});

/** GET /trades?limit=30 -> latest trades on every coin, newest first, with the coin they belong to. */
app.get('/trades', async (c) => {
  const limit = Math.min(Number(c.req.query('limit') ?? 30) || 30, 100);
  const rows = await db.select().from(schema.trade).orderBy(desc(schema.trade.timestamp), desc(schema.trade.id)).limit(limit);
  const ids = [...new Set(rows.map((r) => r.token))];
  const tokens = ids.length ? await db.select().from(schema.token).where(inArray(schema.token.address, ids)) : [];
  const by = new Map(tokens.map((t) => [t.address, t]));
  return c.json(
    json(
      rows.map((r) => {
        const t = by.get(r.token);
        return { ...r, token: { address: r.token, name: t?.name ?? '', symbol: t?.symbol ?? '', metadataUri: t?.metadataUri ?? '' } };
      }),
    ),
  );
});

/** GET /holders/:address -> top 25 holders with their share of the supply; contracts are tagged. */
app.get('/holders/:address', async (c) => {
  const address = c.req.param('address').toLowerCase() as `0x${string}`;
  const [t] = await db.select().from(schema.token).where(eq(schema.token.address, address)).limit(1);
  if (!t) return c.json({ error: 'not found' }, 404);
  const rows = await db
    .select()
    .from(schema.balance)
    .where(and(eq(schema.balance.token, address), gt(schema.balance.amount, 0n)))
    .orderBy(desc(schema.balance.amount))
    .limit(25);
  const tag = (h: string) =>
    h === t.creator.toLowerCase()
      ? 'creator'
      : h === BURN
        ? 'burned'
        : h === t.curve.toLowerCase()
          ? t.mode === 'DIRECT'
            ? 'launcher'
            : 'curve'
          : h === POOL_MANAGER
            ? 'pool'
            : STAKES.includes(h)
              ? 'staking'
              : undefined;
  return c.json(
    json(rows.map((b) => ({ address: b.holder, balance: b.amount, share: Number((b.amount * 1_000_000n) / SUPPLY) / 10_000, tag: tag(b.holder.toLowerCase()) }))),
  );
});

/** GET /series?bucket=21600&n=32 -> activity per time bucket (volume, trades, launches, fee split). */
app.get('/series', async (c) => {
  const bucket = BigInt(Math.max(300, Math.min(Number(c.req.query('bucket') ?? 21_600) || 21_600, 7 * 86_400)));
  const n = BigInt(Math.max(2, Math.min(Number(c.req.query('n') ?? 32) || 32, 200)));
  const now = await chainNow();
  const start = (now / bucket) * bucket - (n - 1n) * bucket;
  const out = Array.from({ length: Number(n) }, (_, k) => ({ t: Number(start + BigInt(k) * bucket), volume: 0n, trades: 0, launches: 0, creator: 0n, protocol: 0n, stakers: 0n }));
  // Bucket index in SQL; start and bucket are integers worked out above, never request text.
  const slot = (ts: PgColumn) => sql<number>`floor((${ts} - ${sql.raw(start.toString())}) / ${sql.raw(bucket.toString())})`.mapWith(Number);
  const tr = schema.trade;
  const trades = await db
    .select({
      k: slot(tr.timestamp),
      volume: total(tr.quoteAmount),
      trades: count(),
      creator: creatorPart(tr.tax),
      protocol: protocolPart(tr.tax),
      stakers: stakerPart(tr.tax),
    })
    .from(tr)
    .where(gte(tr.timestamp, start))
    .groupBy(slot(tr.timestamp));
  for (const x of trades) {
    const p = out[x.k];
    if (!p) continue;
    p.volume = x.volume;
    p.trades = x.trades;
    p.creator = x.creator;
    p.protocol = x.protocol;
    p.stakers = x.stakers;
  }
  const launches = await db
    .select({ k: slot(schema.token.createdAt), n: count() })
    .from(schema.token)
    .where(gte(schema.token.createdAt, start))
    .groupBy(slot(schema.token.createdAt));
  for (const x of launches) {
    const p = out[x.k];
    if (p) p.launches = x.n;
  }
  return c.json(json(out));
});

/** GET /stakes -> one row per crowned coin's staking pool. Per-wallet figures are read by the web from the chain. */
app.get('/stakes', async (c) => {
  const tokens = await db.select().from(schema.token).where(eq(schema.token.status, 'MIGRATED'));
  if (tokens.length === 0) return c.json([]);
  const ids = tokens.map((t) => t.address);
  const pools = await db.select().from(schema.stakePool).where(inArray(schema.stakePool.token, ids));
  const now = await chainNow();
  const tr = schema.trade;
  const day = await db
    .select({ token: tr.token, paid: stakerPart(tr.tax) })
    .from(tr)
    .where(and(inArray(tr.token, ids), eq(tr.venue, 'V4'), gt(tr.timestamp, now - DAY)))
    .groupBy(tr.token);
  const paidOf = new Map(day.map((x) => [x.token, x.paid]));
  const decorated = await decorate(tokens);
  return c.json(
    json(
      decorated.map((t) => {
        const p = pools.find((x) => x.token === t.address);
        const staked = p?.staked ?? 0n;
        const paid24h = paidOf.get(t.address) ?? 0n;
        const stakedUsd = (Number(staked / E18) * Number(t.priceE18)) / 1e18;
        return {
          token: t,
          staked,
          stakers: p?.stakers ?? 0,
          paid24h,
          paidAll: p?.rewards ?? 0n,
          apr: stakedUsd > 0 ? ((Number(paid24h) / 1e6) * 365 * 100) / stakedUsd : 0,
          mine: 0n,
          pending: 0n,
        };
      }),
    ),
  );
});

/**
 * GET /reserve -> USDC behind every curve, how much of it is in Tydro, and Tydro's current USDC rate.
 * Crowned coins whose liquidity has not moved yet (GRADUATED) still hold their reserve, so they are included.
 */
app.get('/reserve', async (c) => {
  const tokens = await db.select().from(schema.token).where(inArray(schema.token.status, ['BONDING', 'GRADUATED']));
  const decorated = await decorate(tokens);
  const inTydro = await Promise.all(
    tokens.map((t) => client.readContract({ address: t.curve, abi: krakCurveAbi, functionName: 'tydroBalance' }).catch(() => 0n)),
  );
  const reserve = await client
    .readContract({ address: d.tydroPool, abi: tydroReserveAbi, functionName: 'getReserveData', args: [d.quote] })
    .catch(() => null);
  const rows = decorated
    .map((t, i) => {
      const lent = inTydro[i] ?? 0n;
      return { token: t, principal: t.principal, inTydro: lent, buffer: t.principal > lent ? t.principal - lent : 0n, interest: t.yieldHarvested };
    })
    .sort((a, b) => (a.principal < b.principal ? 1 : -1));
  const [all] = await db.select({ interest: total(schema.token.yieldHarvested) }).from(schema.token);
  return c.json(
    json({
      apy: reserve ? rayToApy(reserve[2]) : 0,
      principal: rows.reduce((s, r) => s + r.principal, 0n),
      inTydro: rows.reduce((s, r) => s + r.inTydro, 0n),
      buffer: rows.reduce((s, r) => s + r.buffer, 0n),
      interest: all?.interest ?? 0n,
      rows,
    }),
  );
});

/** GET /leaderboard?kind=creators|traders&period=all|7d|24h. Trades are summed in SQL, never loaded one by one. */
app.get('/leaderboard', async (c) => {
  const kind = c.req.query('kind') === 'traders' ? 'traders' : 'creators';
  const period = c.req.query('period');
  const since = period === '24h' ? (await chainNow()) - DAY : period === '7d' ? (await chainNow()) - 7n * DAY : 0n;
  const tr = schema.trade;
  const inPeriod = since ? gt(tr.timestamp, since) : undefined;
  const ref = (t: Token) => ({ address: t.address, name: t.name, symbol: t.symbol, metadataUri: t.metadataUri });
  type Row = { address: `0x${string}`; volume: bigint; earned: bigint; coins: number; trades: number; top?: ReturnType<typeof ref> };
  const list: Row[] = [];
  if (kind === 'creators') {
    const tokens = await db.select().from(schema.token);
    // All time: each coin's own running totals. A period: one grouped query over that period's trades.
    const per = since
      ? new Map(
          (
            await db
              .select({ token: tr.token, volume: total(tr.quoteAmount), trades: count(), earned: creatorPart(tr.tax) })
              .from(tr)
              .where(inPeriod)
              .groupBy(tr.token)
          ).map((x) => [x.token, x]),
        )
      : null;
    const map = new Map<string, Row & { best: bigint }>();
    for (const t of tokens) {
      const p = per ? per.get(t.address) : { volume: t.volume, trades: t.trades, earned: t.creatorEarned };
      const vol = p?.volume ?? 0n;
      let r = map.get(t.creator);
      if (!r) map.set(t.creator, (r = { address: t.creator, volume: 0n, earned: 0n, coins: 0, trades: 0, best: -1n }));
      r.coins++;
      r.trades += p?.trades ?? 0;
      r.volume += vol;
      r.earned += p?.earned ?? 0n;
      if (vol > r.best) {
        r.best = vol;
        r.top = ref(t);
      }
    }
    for (const { best: _best, ...r } of map.values()) list.push(r);
  } else {
    const volume = sum(tr.quoteAmount);
    const top = await db
      .select({ trader: tr.trader, volume: total(tr.quoteAmount), trades: count() })
      .from(tr)
      .where(inPeriod)
      .groupBy(tr.trader)
      .orderBy(desc(volume))
      .limit(50);
    // Each trader's single biggest trade names their top coin.
    const best = top.length
      ? await db
          .selectDistinctOn([tr.trader], { trader: tr.trader, token: tr.token })
          .from(tr)
          .where(and(inArray(tr.trader, top.map((x) => x.trader)), inPeriod))
          .orderBy(tr.trader, desc(tr.quoteAmount))
      : [];
    const coinIds = [...new Set(best.map((x) => x.token))];
    const coins = coinIds.length ? await db.select().from(schema.token).where(inArray(schema.token.address, coinIds)) : [];
    const coinOf = new Map(coins.map((t) => [t.address, t]));
    const bestOf = new Map(best.map((x) => [x.trader, coinOf.get(x.token)]));
    for (const x of top) {
      const t = bestOf.get(x.trader);
      list.push({ address: x.trader, volume: x.volume, earned: 0n, coins: 0, trades: x.trades, top: t ? ref(t) : undefined });
    }
  }
  list.sort((a, b) => {
    const x = kind === 'creators' ? a.earned : a.volume;
    const y = kind === 'creators' ? b.earned : b.volume;
    return x < y ? 1 : x > y ? -1 : 0;
  });
  return c.json(json(list.slice(0, 50)));
});

/** GET /portfolio/:address -> coins held, stakes (with claimable rewards read from the chain), coins launched. */
app.get('/portfolio/:address', async (c) => {
  const who = c.req.param('address').toLowerCase() as `0x${string}`;
  const held = await db
    .select()
    .from(schema.balance)
    .where(and(eq(schema.balance.holder, who), gt(schema.balance.amount, 0n)));
  const stakes = await db
    .select()
    .from(schema.stakePosition)
    .where(and(eq(schema.stakePosition.user, who), gt(schema.stakePosition.amount, 0n)));
  const ids = [...new Set([...held.map((h) => h.token), ...stakes.map((s) => s.token)])];
  const tokens = ids.length ? await decorate(await db.select().from(schema.token).where(inArray(schema.token.address, ids))) : [];
  const by = new Map(tokens.map((t) => [t.address, t]));
  // Each stake keeps its own pending reward: paired before any filtering, so a missing coin cannot shift them.
  // A coin of the second Direct launcher stakes in the second staking contract (stackOf).
  const staking = await Promise.all(
    stakes.map(async (s) => ({
      stake: s,
      pending: await client
        .readContract({ address: stackOf(d, by.get(s.token) ?? {}).stake, abi: krakFlexStakeAbi, functionName: 'pending', args: [s.token, who] })
        .catch(() => 0n),
    })),
  );
  const launched = await decorate(await db.select().from(schema.token).where(eq(schema.token.creator, who)).orderBy(desc(schema.token.createdAt)));
  return c.json(
    json({
      holdings: held.filter((h) => by.has(h.token)).map((h) => ({ token: by.get(h.token)!, balance: h.amount })),
      staking: staking.filter((x) => by.has(x.stake.token)).map((x) => ({ token: by.get(x.stake.token)!, staked: x.stake.amount, pending: x.pending })),
      launched,
    }),
  );
});

/** GET /claims/:address -> payouts received by an address. */
app.get('/claims/:address', async (c) => {
  const who = c.req.param('address').toLowerCase() as `0x${string}`;
  const rows = await db.select().from(schema.claim).where(eq(schema.claim.who, who)).orderBy(desc(schema.claim.timestamp));
  return c.json(json(rows));
});

export default app;
