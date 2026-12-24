import type { Address } from 'viem';
import fork from './deployments/fork.json';
// Placeholder (chainId 0) until the mainnet deploy; scripts/deploy-mainnet.sh writes the real addresses here.
import ink from './deployments/ink.json';

/** Addresses written by packages/contracts/script/DeployKrak.s.sol. */
export type KrakDeployment = {
  chainId: number;
  startBlock: number;
  quote: Address;
  tydroPool: Address;
  poolManager: Address;
  curveImplementation: Address;
  migrator: Address;
  stake: Address;
  hook: Address;
  owner: Address;
  treasury: Address;
  factory: Address;
  /** KrakDirectLauncher (Direct launches straight into a Uniswap v4 pool). Missing in deployments made before it existed. */
  directLauncher?: Address;
  /**
   * A second Direct stack added beside the first (script/DeployDirectV2.s.sol, Ink mainnet 2026-12-24: openings of
   * 3,000 / 5,000 / 10,000 instead of 10,000 / 15,000 / 25,000). Same factory and treasury. New Direct launches go
   * here; coins launched on the first launcher, and crowned Curve coins, stay on the first hook and staking contract.
   */
  direct2?: KrakDirectStack;
};

/** A Direct launcher with its own Uniswap v4 hook and staking contract. */
export type KrakDirectStack = { directLauncher: Address; hook: Address; stake: Address; startBlock: number };

export type KrakNetworkName = 'fork' | 'ink';

const deployments: Record<KrakNetworkName, KrakDeployment | null> = {
  fork: (fork as KrakDeployment).chainId === 0 ? null : (fork as KrakDeployment),
  ink: (ink as KrakDeployment).chainId === 57073 ? (ink as KrakDeployment) : null,
};

/** The deployment for `network`, or null when it does not exist yet (the web then runs on sample data). */
export function findDeployment(network: KrakNetworkName): KrakDeployment | null {
  return deployments[network];
}

/** The launcher that takes new Direct launches: the newest stack. Undefined when the deployment has none. */
export function currentDirect(d: KrakDeployment): KrakDirectStack | undefined {
  if (d.direct2) return d.direct2;
  return d.directLauncher ? { directLauncher: d.directLauncher, hook: d.hook, stake: d.stake, startBlock: d.startBlock } : undefined;
}

/** Every hook with its staking contract, the first one first. */
export function hookStacks(d: KrakDeployment): { hook: Address; stake: Address }[] {
  return [{ hook: d.hook, stake: d.stake }, ...(d.direct2 ? [{ hook: d.direct2.hook, stake: d.direct2.stake }] : [])];
}

/**
 * The hook and staking contract a coin trades and stakes through. `curve` is the indexer's field: the curve of a
 * Curve coin, or the launcher of a Direct coin. Only coins of the second Direct launcher use the second stack.
 */
export function stackOf(d: KrakDeployment, coin: { curve?: string | null }): { hook: Address; stake: Address } {
  const v2 = d.direct2 && coin.curve && coin.curve.toLowerCase() === d.direct2.directLauncher.toLowerCase();
  return v2 ? { hook: d.direct2!.hook, stake: d.direct2!.stake } : { hook: d.hook, stake: d.stake };
}

/** The deployment for `network`; throws a readable error when it does not exist yet. */
export function getDeployment(network: KrakNetworkName): KrakDeployment {
  const d = deployments[network];
  if (!d) throw new Error(`KrakINK belum di-deploy di "${network}". Untuk fork: npm run fork:deploy`);
  return d;
}
