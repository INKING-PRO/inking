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
};

export type KrakNetworkName = 'fork' | 'ink';

const deployments: Record<KrakNetworkName, KrakDeployment | null> = {
  fork: (fork as KrakDeployment).chainId === 0 ? null : (fork as KrakDeployment),
  ink: (ink as KrakDeployment).chainId === 57073 ? (ink as KrakDeployment) : null,
};

/** The deployment for `network`, or null when it does not exist yet (the web then runs on sample data). */
export function findDeployment(network: KrakNetworkName): KrakDeployment | null {
  return deployments[network];
}

/** The deployment for `network`; throws a readable error when it does not exist yet. */
export function getDeployment(network: KrakNetworkName): KrakDeployment {
  const d = deployments[network];
  if (!d) throw new Error(`KrakINK belum di-deploy di "${network}". Untuk fork: npm run fork:deploy`);
  return d;
}
