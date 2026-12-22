'use client';

import type { Transport } from 'viem';
import { createConfig, http } from 'wagmi';
import { injected, mock } from 'wagmi/connectors';
import { chain, DEV_ACCOUNTS, IS_FORK, LIVE } from './net';

/** Browser wagmi config. RPC goes through this origin's /rpc proxy (src/app/rpc/route.ts; works from a phone on the same Wi-Fi). */
export function makeWagmiConfig() {
  const rpc = typeof window === 'undefined' ? chain.rpcUrls.default.http[0] : `${window.location.origin}/rpc`;
  return createConfig({
    chains: [chain],
    // Sample mode has no contracts to talk to, so no wallet is offered at all.
    connectors: !LIVE ? [] : [
      injected(),
      // Fork only: anvil's unlocked test accounts, so every flow can be clicked through without a wallet extension.
      ...(IS_FORK ? [mock({ accounts: [...DEV_ACCOUNTS] as unknown as [`0x${string}`, ...`0x${string}`[]], features: { reconnect: true } })] : []),
    ],
    // One chain at a time, so one transport; the cast covers the fork | ink union of chain ids.
    transports: { [chain.id]: http(rpc) } as Record<(typeof chain)['id'], Transport>,
    ssr: true,
  });
}
