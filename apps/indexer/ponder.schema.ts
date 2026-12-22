import { index, onchainTable } from 'ponder';

/** One row per launched token. Amounts in quote units (USDC, 6 decimals) unless noted. */
export const token = onchainTable(
  'token',
  (t) => ({
    address: t.hex().primaryKey(),
    curve: t.hex().notNull(),
    creator: t.hex().notNull(),
    name: t.text().notNull(),
    symbol: t.text().notNull(),
    metadataUri: t.text().notNull(),
    createdAt: t.bigint().notNull(),
    status: t.text().notNull(), // BONDING | GRADUATED | MIGRATED
    mode: t.text().notNull(), // CURVE (bonding curve first) | DIRECT (straight into a Uniswap v4 pool)
    virtualQuote: t.bigint().notNull(),
    tokensSold: t.bigint().notNull(), // 18 decimals
    principal: t.bigint().notNull(),
    priceE18: t.bigint().notNull(), // USD price of one whole token, 18 decimals
    startPriceE18: t.bigint().notNull(), // launch price, same scale: the curve's first price, or the Direct pool's opening price
    volume: t.bigint().notNull(), // gross, both venues
    taxTotal: t.bigint().notNull(),
    creatorEarned: t.bigint().notNull(), // 1.5% tax (curve + v4) + 20% of harvested yield
    yieldHarvested: t.bigint().notNull(),
    trades: t.integer().notNull(),
    lastTradeAt: t.bigint().notNull(),
    poolId: t.hex(),
  }),
  (table) => ({ creatorIdx: index().on(table.creator), statusIdx: index().on(table.status) }),
);

/** Curve address -> token (curve events only carry the curve address). */
export const curveToken = onchainTable('curve_token', (t) => ({
  curve: t.hex().primaryKey(),
  token: t.hex().notNull(),
}));

/** Every trade on the curve or the v4 pool. `quoteAmount` is gross: paid incl. tax (buy) / before tax (sell). */
export const trade = onchainTable(
  'trade',
  (t) => ({
    id: t.text().primaryKey(),
    token: t.hex().notNull(),
    trader: t.hex().notNull(),
    venue: t.text().notNull(), // CURVE | V4
    isBuy: t.boolean().notNull(),
    quoteAmount: t.bigint().notNull(),
    tokenAmount: t.bigint().notNull(),
    tax: t.bigint().notNull(),
    priceE18: t.bigint().notNull(),
    timestamp: t.bigint().notNull(),
    txHash: t.hex().notNull(),
  }),
  (table) => ({
    tokenIdx: index().on(table.token),
    timeIdx: index().on(table.timestamp),
    tokenTimeIdx: index().on(table.token, table.timestamp),
  }),
);

/** Fee and reward payouts. kind: CREATOR_CURVE | CREATOR_V4 | PROTOCOL_CURVE | PROTOCOL_V4 | STAKER */
export const claim = onchainTable('claim', (t) => ({
  id: t.text().primaryKey(),
  token: t.hex(),
  who: t.hex().notNull(),
  kind: t.text().notNull(),
  amount: t.bigint().notNull(),
  timestamp: t.bigint().notNull(),
}));

/** Current staked amount per (token, user). */
export const stakePosition = onchainTable('stake_position', (t) => ({
  id: t.text().primaryKey(),
  token: t.hex().notNull(),
  user: t.hex().notNull(),
  amount: t.bigint().notNull(),
}));

/** Platform totals (single row, id "all"). */
export const stats = onchainTable('stats', (t) => ({
  id: t.text().primaryKey(),
  tokens: t.integer().notNull(),
  volume: t.bigint().notNull(),
  creatorEarned: t.bigint().notNull(),
  yieldHarvested: t.bigint().notNull(),
  stakerRewards: t.bigint().notNull(),
  protocolTax: t.bigint().notNull(), // 1.0% of the 3% tax (tax / 3 per trade, as KrakTax.split rounds)
  migrationFees: t.bigint().notNull(), // 2% of the principal, kept when a curve moves to its v4 pool
  protocolYield: t.bigint().notNull(), // 10% of harvested reserve interest
}));

/** Coin balance per (token, holder), from Transfer events. Contracts (curve, pool, staking) are holders too. */
export const balance = onchainTable(
  'balance',
  (t) => ({
    id: t.text().primaryKey(),
    token: t.hex().notNull(),
    holder: t.hex().notNull(),
    amount: t.bigint().notNull(),
  }),
  (table) => ({ tokenIdx: index().on(table.token), holderIdx: index().on(table.holder) }),
);

/** Staking pool per crowned coin. `rewards` = USDC notified to stakers so far. */
export const stakePool = onchainTable('stake_pool', (t) => ({
  token: t.hex().primaryKey(),
  staked: t.bigint().notNull(),
  stakers: t.integer().notNull(),
  rewards: t.bigint().notNull(),
}));
