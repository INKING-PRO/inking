'use client';

import { createPublicClient, http, type PublicClient } from 'viem';
import { ink } from 'viem/chains';
import { aaveOracleAbi, ETH_USDC_POOL, inkMainnetAddresses, rayToApy, tydroReserveAbi, v4QuoterAbi, WETH_INK } from '@krakink/shared';

/**
 * Real Ink mainnet, read through our own /rpc-ink proxy. Used for figures that exist before INKING is deployed:
 * the ETH price, Tydro's USDC rate, the latest block, and ETH -> USDC quotes on the real Uniswap pool.
 */
export const inkClient = createPublicClient({ chain: ink, transport: http('/rpc-ink') }) as PublicClient;

export type Market = { ethUsd?: number; apy?: number; block?: bigint; at?: number };

export async function readMarket(): Promise<Market> {
  const [price, reserve, block] = await Promise.all([
    inkClient.readContract({ address: inkMainnetAddresses.tydro.oracle.address, abi: aaveOracleAbi, functionName: 'getAssetPrice', args: [WETH_INK] }),
    inkClient.readContract({
      address: inkMainnetAddresses.tydro.pool.address,
      abi: tydroReserveAbi,
      functionName: 'getReserveData',
      args: [inkMainnetAddresses.tokens.USDC.address],
    }),
    inkClient.getBlockNumber(),
  ]);
  return { ethUsd: Number(price) / 1e8, apy: rayToApy(reserve[2]), block, at: Date.now() };
}

/** USDC out for `wei` of ETH on the ETH/USDC Uniswap v4 pool, from the quoter on whichever chain `client` reads. */
export async function quoteEthToUsdc(client: PublicClient, wei: bigint): Promise<bigint> {
  const { result } = await client.simulateContract({
    address: inkMainnetAddresses.uniswapV4.v4Quoter.address,
    abi: v4QuoterAbi,
    functionName: 'quoteExactInputSingle',
    args: [{ poolKey: ETH_USDC_POOL, zeroForOne: true, exactAmount: wei, hookData: '0x' }],
  });
  return result[0];
}
