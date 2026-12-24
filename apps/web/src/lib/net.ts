import type { Address } from 'viem';
import { currentDirect, findDeployment, hookStacks, ink, inkMainnetAddresses, stackOf, type KrakDeployment, type KrakNetworkName } from '@krakink/shared';
import { ANVIL_ACCOUNTS, forkChain } from '@krakink/shared/fork';

/**
 * Which chain the app runs against. `fork` = local anvil fork of Ink mainnet (dev), `ink` = Ink mainnet.
 * Development falls back to the fork. A production build must name it, so a live site can never quietly run on the fork.
 */
const named = process.env.NEXT_PUBLIC_KRAK_NETWORK || undefined;
if (named !== undefined && named !== 'fork' && named !== 'ink') {
  throw new Error(`NEXT_PUBLIC_KRAK_NETWORK must be "ink" or "fork", not "${named}".`);
}
if (named === undefined && process.env.NODE_ENV === 'production') {
  throw new Error('NEXT_PUBLIC_KRAK_NETWORK is not set. Set it to "ink" (Ink mainnet) or "fork" (local test chain) before building or starting the web app.');
}
export const NETWORK: KrakNetworkName = named ?? 'fork';
export const IS_FORK = NETWORK === 'fork';
export const chain = IS_FORK ? forkChain : ink;
/** Short network name for people: the chip in the header, wallet messages. */
export const NETWORK_NAME = IS_FORK ? 'Ink fork (local)' : 'Ink mainnet';

/** Block explorer for transaction links. The local fork has none. */
export const EXPLORER = IS_FORK ? null : 'https://explorer.inkonchain.com';
export const txUrl = (hash: string | undefined) => (EXPLORER && hash ? `${EXPLORER}/tx/${hash}` : undefined);

const found = findDeployment(NETWORK);

/**
 * Sample mode: no contracts deployed for this network yet (or forced with NEXT_PUBLIC_INKING_SAMPLE=1).
 * The app then shows built-in sample data, never touches the chain, and says so on screen.
 */
export const SAMPLE = !found || process.env.NEXT_PUBLIC_INKING_SAMPLE === '1';
// A live site must never show sample coins by accident: production without contracts needs the sample switch on purpose.
if (!found && process.env.NODE_ENV === 'production' && process.env.NEXT_PUBLIC_INKING_SAMPLE !== '1') {
  throw new Error(
    `No INKING contracts for "${NETWORK}" (packages/shared/src/deployments/${NETWORK}.json). Deploy first (scripts/deploy-mainnet.sh), or set NEXT_PUBLIC_INKING_SAMPLE=1 for a sample-data site.`,
  );
}
export const LIVE = !SAMPLE;

const ZERO = '0x0000000000000000000000000000000000000000' as Address;
const none: KrakDeployment = {
  chainId: 0,
  startBlock: 0,
  quote: ZERO,
  tydroPool: ZERO,
  poolManager: ZERO,
  curveImplementation: ZERO,
  migrator: ZERO,
  stake: ZERO,
  hook: ZERO,
  owner: ZERO,
  treasury: ZERO,
  factory: ZERO,
};
/** Our contracts. In sample mode every address is zero and nothing reads them. */
export const deployment: KrakDeployment = found ?? none;

/** The Direct launcher that takes new launches (the newest one), with its hook and staking contract. */
export const directNow = currentDirect(deployment);
/** Every hook with its staking contract (the first stack, plus the second Direct stack when it exists). */
export const hookList = hookStacks(deployment);
/** The hook and staking contract of one coin (from its indexer row: `curve` names its curve or Direct launcher). */
export const stackFor = (coin: { curve?: string | null }) => stackOf(deployment, coin);

/** Official Ink contracts (identical on the fork). */
export const ext = {
  usdc: inkMainnetAddresses.tokens.USDC.address,
  universalRouter: inkMainnetAddresses.uniswapV4.universalRouter.address,
  permit2: inkMainnetAddresses.uniswapV4.permit2.address,
  v4Quoter: inkMainnetAddresses.uniswapV4.v4Quoter.address,
} satisfies Record<string, Address>;

/** anvil test accounts offered as "dev wallets" on the fork only (public test keys, local chain). */
export const DEV_ACCOUNTS = IS_FORK && LIVE ? ANVIL_ACCOUNTS.slice(1) : [];

export const API = '/idx';

/** Curve constants (KrakCurve). These four are fixed in the contract. */
export const VIRTUAL_TOKEN_RESERVE = 1_074_000_000n * 10n ** 18n;
export const CURVE_SUPPLY = 800_000_000n * 10n ** 18n;
export const TOTAL_SUPPLY = 1_000_000_000n * 10n ** 18n;
export const MAX_DEV_BUY_TOKENS = 50_000_000n * 10n ** 18n;
/**
 * The crown target ($50,000) and the virtual USDC reserve it implies. The factory owner can change the target for
 * future launches, so a live coin's own figure comes from its row (`thresholdOf` in amount.ts). These are only
 * fallbacks, for the sample set and for rows that do not carry `virtualQuote`.
 */
export const GRADUATION_QUOTE = 50_000n * 10n ** 6n;
export const VIRTUAL_QUOTE_RESERVE = 17_125n * 10n ** 6n;
