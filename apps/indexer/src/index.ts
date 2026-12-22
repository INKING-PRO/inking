import { ponder, type Context } from 'ponder:registry';
import { balance, claim, curveToken, stakePool, stakePosition, stats, token, trade } from 'ponder:schema';
import { parseAbi, parseEventLogs, type Log } from 'viem';
import { getDeployment, inkMainnetAddresses, krakCurveAbi, krakTokenAbi, type KrakNetworkName } from '@krakink/shared';
import { directOpenSqrtPrice, priceE18FromSqrt } from './v4price';

const deployment = getDeployment((process.env.KRAK_NETWORK || 'fork') as KrakNetworkName);
const POOL_MANAGER = deployment.poolManager.toLowerCase();
const QUOTE = deployment.quote.toLowerCase();
const STATE_VIEW = inkMainnetAddresses.uniswapV4.stateView.address;

const VIRTUAL_TOKEN_RESERVE = 1_074_000_000n * 10n ** 18n;
/** priceE18 = USD price of one whole token with 18 decimals (USDC has 6, so quote units need 1e12 more). */
const PRICE_SCALE = 10n ** 30n;
const ZERO = 0n;
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

const poolManagerAbi = parseAbi([
  'event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)',
]);
const stateViewAbi = parseAbi([
  'function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)',
]);

/** 1.5% of a 3% tax: the creator half, rounded down (same as KrakTax.split). */
const creatorShare = (tax: bigint) => tax / 2n;
/** 1.0% of a 3% tax: the protocol third, rounded down (same as KrakTax.split). */
const protocolShare = (tax: bigint) => tax / 3n;
/** Pools sort their two currencies by address: the coin is currency0 when its address is below USDC's. */
const tokenIs0 = (t: `0x${string}`) => t.toLowerCase() < QUOTE;

type Ctx = Context;
type StatsDelta = {
  tokens?: number;
  volume?: bigint;
  creatorEarned?: bigint;
  yieldHarvested?: bigint;
  stakerRewards?: bigint;
  protocolTax?: bigint;
  migrationFees?: bigint;
  protocolYield?: bigint;
};

async function bumpStats(context: Ctx, d: StatsDelta) {
  await context.db
    .insert(stats)
    .values({
      id: 'all',
      tokens: d.tokens ?? 0,
      volume: d.volume ?? ZERO,
      creatorEarned: d.creatorEarned ?? ZERO,
      yieldHarvested: d.yieldHarvested ?? ZERO,
      stakerRewards: d.stakerRewards ?? ZERO,
      protocolTax: d.protocolTax ?? ZERO,
      migrationFees: d.migrationFees ?? ZERO,
      protocolYield: d.protocolYield ?? ZERO,
    })
    .onConflictDoUpdate((row) => ({
      tokens: row.tokens + (d.tokens ?? 0),
      volume: row.volume + (d.volume ?? ZERO),
      creatorEarned: row.creatorEarned + (d.creatorEarned ?? ZERO),
      yieldHarvested: row.yieldHarvested + (d.yieldHarvested ?? ZERO),
      stakerRewards: row.stakerRewards + (d.stakerRewards ?? ZERO),
      protocolTax: row.protocolTax + (d.protocolTax ?? ZERO),
      migrationFees: row.migrationFees + (d.migrationFees ?? ZERO),
      protocolYield: row.protocolYield + (d.protocolYield ?? ZERO),
    }));
}

async function tokenOfCurve(context: Ctx, curve: `0x${string}`) {
  const row = await context.db.find(curveToken, { curve });
  if (!row) throw new Error(`unknown curve ${curve}`);
  return row.token;
}

ponder.on('KrakFactory:TokenLaunched', async ({ event, context }) => {
  const { token: address, curve, creator, name, symbol, metadataURI } = event.args;
  const virtualQuote = await context.client.readContract({
    abi: krakCurveAbi,
    address: curve,
    functionName: 'virtualQuoteReserve',
  });
  // The curve's first price: virtual quote over virtual tokens, nothing sold yet.
  const startPriceE18 = (virtualQuote * PRICE_SCALE) / VIRTUAL_TOKEN_RESERVE;
  await context.db.insert(curveToken).values({ curve, token: address });
  await context.db.insert(token).values({
    address,
    curve,
    creator,
    name,
    symbol,
    metadataUri: metadataURI,
    createdAt: event.block.timestamp,
    status: 'BONDING',
    mode: 'CURVE',
    virtualQuote,
    tokensSold: ZERO,
    principal: ZERO,
    priceE18: startPriceE18,
    startPriceE18,
    volume: ZERO,
    taxTotal: ZERO,
    creatorEarned: ZERO,
    yieldHarvested: ZERO,
    trades: 0,
    lastTradeAt: event.block.timestamp,
  });
  await bumpStats(context, { tokens: 1 });
});

ponder.on('KrakCurve:Trade', async ({ event, context }) => {
  const { trader, recipient, isBuy, quoteAmount, tax, tokenAmount, principalAfter, tokensSoldAfter } = event.args;
  const address = await tokenOfCurve(context, event.log.address);
  const row = await context.db.find(token, { address });
  if (!row) return;
  const priceE18 = ((row.virtualQuote + principalAfter) * PRICE_SCALE) / (VIRTUAL_TOKEN_RESERVE - tokensSoldAfter);
  await context.db.insert(trade).values({
    id: event.id,
    token: address,
    trader: isBuy ? recipient : trader,
    venue: 'CURVE',
    isBuy,
    quoteAmount,
    tokenAmount,
    tax,
    priceE18,
    timestamp: event.block.timestamp,
    txHash: event.transaction.hash,
  });
  await context.db.update(token, { address }).set((r) => ({
    tokensSold: tokensSoldAfter,
    principal: principalAfter,
    priceE18,
    volume: r.volume + quoteAmount,
    taxTotal: r.taxTotal + tax,
    creatorEarned: r.creatorEarned + creatorShare(tax),
    trades: r.trades + 1,
    lastTradeAt: event.block.timestamp,
  }));
  await bumpStats(context, { volume: quoteAmount, creatorEarned: creatorShare(tax), protocolTax: protocolShare(tax) });
});

ponder.on('KrakCurve:Graduated', async ({ event, context }) => {
  const address = await tokenOfCurve(context, event.log.address);
  await context.db.update(token, { address }).set({ status: 'GRADUATED' });
});

ponder.on('KrakCurve:Migrated', async ({ event, context }) => {
  const address = await tokenOfCurve(context, event.log.address);
  await context.db.update(token, { address }).set({ status: 'MIGRATED', poolId: event.args.poolId, principal: ZERO });
  // The 2% of the principal the curve keeps for the protocol on the way to its v4 pool.
  await bumpStats(context, { migrationFees: event.args.migrationFee });
});

ponder.on('KrakCurve:YieldHarvested', async ({ event, context }) => {
  const address = await tokenOfCurve(context, event.log.address);
  const { total, toCreator, toProtocol } = event.args;
  await context.db.update(token, { address }).set((r) => ({
    yieldHarvested: r.yieldHarvested + total,
    creatorEarned: r.creatorEarned + toCreator,
  }));
  await bumpStats(context, { yieldHarvested: total, creatorEarned: toCreator, protocolYield: toProtocol });
});

/** setCreator moved the creator role (and future fee claims) to another wallet. */
ponder.on('KrakCurve:CreatorChanged', async ({ event, context }) => {
  const address = await tokenOfCurve(context, event.log.address);
  await context.db.update(token, { address }).set({ creator: event.args.newCreator });
});

ponder.on('KrakDirectLauncher:CreatorChanged', async ({ event, context }) => {
  const address = event.args.token;
  if (!(await context.db.find(token, { address }))) return;
  await context.db.update(token, { address }).set({ creator: event.args.next });
});

ponder.on('KrakCurve:CreatorFeesClaimed', async ({ event, context }) => {
  const address = await tokenOfCurve(context, event.log.address);
  await context.db.insert(claim).values({
    id: event.id,
    token: address,
    who: event.args.creator,
    kind: 'CREATOR_CURVE',
    amount: event.args.amount,
    timestamp: event.block.timestamp,
  });
});

ponder.on('KrakCurve:ProtocolFeesClaimed', async ({ event, context }) => {
  const address = await tokenOfCurve(context, event.log.address);
  await context.db.insert(claim).values({
    id: event.id,
    token: address,
    who: event.args.treasury,
    kind: 'PROTOCOL_CURVE',
    amount: event.args.amount,
    timestamp: event.block.timestamp,
  });
});

/**
 * The pool's price right after this swap: the PoolManager's own Swap log for this pool just before the hook's
 * Swapped log (exact even with several swaps in one block), else StateView slot0 at the event's block.
 */
async function priceAfterSwap(context: Ctx, logs: Log[], address: `0x${string}`, poolId: `0x${string}`, logIndex: number) {
  const swaps = parseEventLogs({ abi: poolManagerAbi, eventName: 'Swap', logs }).filter(
    (l) => l.address.toLowerCase() === POOL_MANAGER && l.args.id.toLowerCase() === poolId.toLowerCase() && l.logIndex < logIndex,
  );
  let sqrtP = swaps[swaps.length - 1]?.args.sqrtPriceX96;
  if (sqrtP === undefined) {
    [sqrtP] = await context.client.readContract({ abi: stateViewAbi, address: STATE_VIEW, functionName: 'getSlot0', args: [poolId] });
  }
  return priceE18FromSqrt(sqrtP, tokenIs0(address));
}

/**
 * Who really traded: the wallet the coins went to (buy) or came from (sell) through the PoolManager in this
 * transaction, followed through a forwarding contract (an aggregator that receives the coins and passes the same
 * amount on). tx.from would credit bundlers and relayers instead. Null when the transaction has no such transfer.
 */
function traderOf(logs: Log[], coin: `0x${string}`, isBuy: boolean, amount: bigint, logIndex: number): `0x${string}` | null {
  const moves = parseEventLogs({ abi: krakTokenAbi, eventName: 'Transfer', logs })
    .filter((l) => l.address.toLowerCase() === coin.toLowerCase())
    .map((l) => ({ from: l.args.from.toLowerCase(), to: l.args.to.toLowerCase(), value: l.args.value, at: l.logIndex }));
  const legs = moves.filter((m) => (isBuy ? m.from === POOL_MANAGER : m.to === POOL_MANAGER));
  // The leg nearest this swap, preferring one that moved exactly the swapped amount.
  const nearest = (xs: typeof moves) => xs.sort((a, b) => Math.abs(a.at - logIndex) - Math.abs(b.at - logIndex))[0];
  let leg = nearest(legs.filter((m) => m.value === amount)) ?? nearest(legs);
  if (!leg) return null;
  const end = (a: string) => a === POOL_MANAGER || a === ZERO_ADDRESS;
  for (let hop = 0; hop < 3; hop++) {
    const { from, to, at, value } = leg;
    const next = isBuy
      ? moves.find((m) => m.from === to && m.at > at && m.value === value && !end(m.to))
      : [...moves].reverse().find((m) => m.to === from && m.at < at && m.value === value && !end(m.from));
    if (!next) break;
    leg = next;
  }
  return (isBuy ? leg.to : leg.from) as `0x${string}`;
}

ponder.on('KrakV4Hook:Swapped', async ({ event, context }) => {
  const { token: address, isBuy, quoteAmount, tokenAmount, tax } = event.args;
  if (tokenAmount === ZERO) return;
  const row = await context.db.find(token, { address });
  if (!row) return;
  // Pool side -> trader side gross: a buyer paid pool + tax; a seller's gross is the pool output.
  const gross = isBuy ? quoteAmount + tax : quoteAmount;
  const { logs } = await context.client.getTransactionReceipt({ hash: event.transaction.hash });
  const priceE18 = row.poolId
    ? await priceAfterSwap(context, logs, address, row.poolId, event.log.logIndex)
    : (quoteAmount * PRICE_SCALE) / tokenAmount;
  await context.db.insert(trade).values({
    id: event.id,
    token: address,
    trader: traderOf(logs, address, isBuy, tokenAmount, event.log.logIndex) ?? event.transaction.from,
    venue: 'V4',
    isBuy,
    quoteAmount: gross,
    tokenAmount,
    tax,
    priceE18,
    timestamp: event.block.timestamp,
    txHash: event.transaction.hash,
  });
  await context.db.update(token, { address }).set((r) => ({
    priceE18,
    volume: r.volume + gross,
    taxTotal: r.taxTotal + tax,
    creatorEarned: r.creatorEarned + creatorShare(tax),
    trades: r.trades + 1,
    lastTradeAt: event.block.timestamp,
  }));
  await bumpStats(context, { volume: gross, creatorEarned: creatorShare(tax), protocolTax: protocolShare(tax) });
});

ponder.on('KrakV4Hook:CreatorFeesClaimed', async ({ event, context }) => {
  await context.db.insert(claim).values({
    id: event.id,
    token: event.args.token,
    who: event.args.creator,
    kind: 'CREATOR_V4',
    amount: event.args.amount,
    timestamp: event.block.timestamp,
  });
});

ponder.on('KrakV4Hook:ProtocolFeesClaimed', async ({ event, context }) => {
  await context.db.insert(claim).values({
    id: event.id,
    token: null,
    who: event.args.treasury,
    kind: 'PROTOCOL_V4',
    amount: event.args.amount,
    timestamp: event.block.timestamp,
  });
});

async function moveBalance(context: Ctx, t: `0x${string}`, from: `0x${string}`, to: `0x${string}`, value: bigint) {
  if (value === ZERO) return;
  if (from !== ZERO_ADDRESS) {
    await context.db
      .insert(balance)
      .values({ id: `${t}-${from}`, token: t, holder: from, amount: -value })
      .onConflictDoUpdate((r) => ({ amount: r.amount - value }));
  }
  if (to !== ZERO_ADDRESS) {
    await context.db
      .insert(balance)
      .values({ id: `${t}-${to}`, token: t, holder: to, amount: value })
      .onConflictDoUpdate((r) => ({ amount: r.amount + value }));
  }
}

ponder.on('KrakToken:Transfer', async ({ event, context }) => {
  await moveBalance(context, event.log.address, event.args.from, event.args.to, event.args.value);
});

ponder.on('KrakDirectToken:Transfer', async ({ event, context }) => {
  await moveBalance(context, event.log.address, event.args.from, event.args.to, event.args.value);
});

/** A coin launched straight into its Uniswap v4 pool. Its trades arrive as the hook's Swapped events. */
ponder.on('KrakDirectLauncher:DirectLaunched', async ({ event, context }) => {
  const { token: address, creator, poolId, name, symbol, metadataURI, startMarketCap } = event.args;
  // The pool opens at the tier market cap rounded down to the tick spacing (KrakDirectLauncher._range), up to ~2% off.
  const is0 = tokenIs0(address);
  const startPriceE18 = priceE18FromSqrt(directOpenSqrtPrice(startMarketCap, is0), is0);
  await context.db.insert(token).values({
    address,
    curve: event.log.address,
    creator,
    name,
    symbol,
    metadataUri: metadataURI,
    createdAt: event.block.timestamp,
    status: 'MIGRATED',
    mode: 'DIRECT',
    // Kept as the chosen tier market cap (quote units); the exact opening price is startPriceE18.
    virtualQuote: startMarketCap,
    tokensSold: ZERO,
    principal: ZERO,
    priceE18: startPriceE18,
    startPriceE18,
    volume: ZERO,
    taxTotal: ZERO,
    creatorEarned: ZERO,
    yieldHarvested: ZERO,
    trades: 0,
    lastTradeAt: event.block.timestamp,
    poolId,
  });
  await bumpStats(context, { tokens: 1 });
});

async function bumpPool(context: Ctx, t: `0x${string}`, d: { staked?: bigint; stakers?: number; rewards?: bigint }) {
  await context.db
    .insert(stakePool)
    .values({ token: t, staked: d.staked ?? ZERO, stakers: d.stakers ?? 0, rewards: d.rewards ?? ZERO })
    .onConflictDoUpdate((r) => ({
      staked: r.staked + (d.staked ?? ZERO),
      stakers: r.stakers + (d.stakers ?? 0),
      rewards: r.rewards + (d.rewards ?? ZERO),
    }));
}

ponder.on('KrakFlexStake:Staked', async ({ event, context }) => {
  const { token: t, user, amount } = event.args;
  const before = await context.db.find(stakePosition, { id: `${t}-${user}` });
  await context.db
    .insert(stakePosition)
    .values({ id: `${t}-${user}`, token: t, user, amount })
    .onConflictDoUpdate((r) => ({ amount: r.amount + amount }));
  await bumpPool(context, t, { staked: amount, stakers: !before || before.amount === ZERO ? 1 : 0 });
});

ponder.on('KrakFlexStake:Unstaked', async ({ event, context }) => {
  const { token: t, user, amount } = event.args;
  const after = await context.db.update(stakePosition, { id: `${t}-${user}` }).set((r) => ({ amount: r.amount - amount }));
  await bumpPool(context, t, { staked: -amount, stakers: after.amount === ZERO ? -1 : 0 });
});

ponder.on('KrakFlexStake:RewardNotified', async ({ event, context }) => {
  await bumpStats(context, { stakerRewards: event.args.amount });
  await bumpPool(context, event.args.token, { rewards: event.args.amount });
});

ponder.on('KrakFlexStake:RewardClaimed', async ({ event, context }) => {
  await context.db.insert(claim).values({
    id: event.id,
    token: event.args.token,
    who: event.args.user,
    kind: 'STAKER',
    amount: event.args.amount,
    timestamp: event.block.timestamp,
  });
});
