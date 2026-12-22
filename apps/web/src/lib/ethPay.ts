'use client';

import { useEffect, useState } from 'react';
import type { Abi, PublicClient } from 'viem';
import { usePublicClient } from 'wagmi';
import { encodeExactInSingle, ETH_USDC_POOL, universalRouterAbi } from '@krakink/shared';
import { nowSec } from './format';
import { inkClient, quoteEthToUsdc } from './market';
import { ext, LIVE } from './net';
import type { Step } from './tx';

/**
 * Pay with ETH: the ETH is swapped to USDC on Uniswap v4 (ETH/USDC 0.30% pool) first, then the normal USDC
 * buy runs with the least USDC that swap can return. Our contracts never see ETH.
 */

/** Slippage allowed on the ETH -> USDC leg: 1%. */
export const ethLegMin = (usdc: bigint) => usdc - usdc / 100n;

/** Live quote for `wei` of ETH. In sample mode it reads real Ink mainnet; live, the chain the app is on. */
export function useEthQuote(wei: bigint) {
  const pub = usePublicClient();
  const [q, setQ] = useState<{ wei: bigint; usdc: bigint } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (wei <= 0n) return;
    let on = true;
    const t = setTimeout(() => {
      const client = (LIVE && pub ? pub : inkClient) as PublicClient;
      quoteEthToUsdc(client, wei)
        .then((usdc) => {
          if (!on) return;
          setQ({ wei, usdc });
          setFailed(false);
        })
        .catch(() => on && setFailed(true));
    }, 300);
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [wei, pub]);
  const usdc = q && q.wei === wei && wei > 0n ? q.usdc : undefined;
  return { usdc, min: usdc === undefined ? undefined : ethLegMin(usdc), failed: failed && wei > 0n };
}

/** Said when a step after the swap fails: the USDC from the swap stays in the wallet. */
export const ETH_SWAPPED_NOTE = 'Your ETH was swapped to USDC and is in your wallet. Try again paying with USDC.';

/** The swap step: ETH in (sent as value), at least `minUsdc` USDC out to the sender. */
export function ethSwapStep(wei: bigint, minUsdc: bigint): Step {
  const { commands, inputs, deadline } = encodeExactInSingle({
    key: ETH_USDC_POOL,
    zeroForOne: true,
    amountIn: wei,
    minAmountOut: minUsdc,
    deadline: BigInt(nowSec() + 600),
  });
  return {
    label: 'Swap ETH to USDC',
    address: ext.universalRouter,
    abi: universalRouterAbi as Abi,
    functionName: 'execute',
    args: [commands, inputs, deadline] as const,
    value: wei,
    leavesNote: ETH_SWAPPED_NOTE,
    revertNote: 'The swap failed on-chain, usually because the ETH price moved more than 1%. Your ETH was not spent.',
  };
}
