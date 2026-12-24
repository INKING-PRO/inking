import { createConfig, factory } from 'ponder';
import { getAbiItem, zeroAddress } from 'viem';
import {
  getDeployment,
  hookStacks,
  krakCurveAbi,
  krakDirectLauncherAbi,
  krakFactoryAbi,
  krakFlexStakeAbi,
  krakTokenAbi,
  krakV4HookAbi,
  type KrakNetworkName,
} from '@krakink/shared';
import { FORK_RPC, forkChain } from '@krakink/shared/fork';

// KRAK_NETWORK=fork (default, local anvil fork of Ink) | ink (mainnet, once deployed).
const network = (process.env.KRAK_NETWORK || 'fork') as KrakNetworkName;
const d = getDeployment(network);
// Every Direct launcher, hook and staking contract: the first stack plus the second one when it exists (same events,
// keyed by token, so one handler serves both).
const launchers = [d.directLauncher ?? zeroAddress, ...(d.direct2 ? [d.direct2.directLauncher] : [])];
const hooks = hookStacks(d).map((s) => s.hook);
const stakes = hookStacks(d).map((s) => s.stake);
const chain =
  network === 'fork'
    ? { id: forkChain.id, rpc: process.env.KRAK_RPC || FORK_RPC, disableCache: true }
    : { id: 57073, rpc: process.env.KRAK_RPC || 'https://rpc-gel.inkonchain.com' };

export default createConfig({
  chains: { krak: chain },
  contracts: {
    KrakFactory: { chain: 'krak', abi: krakFactoryAbi, address: d.factory, startBlock: d.startBlock },
    KrakCurve: {
      chain: 'krak',
      abi: krakCurveAbi,
      address: factory({
        address: d.factory,
        event: getAbiItem({ abi: krakFactoryAbi, name: 'TokenLaunched' }),
        parameter: 'curve',
      }),
      startBlock: d.startBlock,
    },
    // Every launched coin, for balances (holders, portfolios).
    KrakToken: {
      chain: 'krak',
      abi: krakTokenAbi,
      address: factory({
        address: d.factory,
        event: getAbiItem({ abi: krakFactoryAbi, name: 'TokenLaunched' }),
        parameter: 'token',
      }),
      startBlock: d.startBlock,
    },
    // Direct launches (straight into a Uniswap v4 pool) and their coins' balances.
    // Always listed so the handlers type-check; a network without the launcher points at the zero address,
    // which never emits, so nothing is indexed there.
    KrakDirectLauncher: { chain: 'krak', abi: krakDirectLauncherAbi, address: launchers, startBlock: d.startBlock },
    KrakDirectToken: {
      chain: 'krak',
      abi: krakTokenAbi,
      address: factory({
        address: launchers,
        event: getAbiItem({ abi: krakDirectLauncherAbi, name: 'DirectLaunched' }),
        parameter: 'token',
      }),
      startBlock: d.startBlock,
    },
    KrakV4Hook: { chain: 'krak', abi: krakV4HookAbi, address: hooks, startBlock: d.startBlock },
    KrakFlexStake: { chain: 'krak', abi: krakFlexStakeAbi, address: stakes, startBlock: d.startBlock },
  },
});
