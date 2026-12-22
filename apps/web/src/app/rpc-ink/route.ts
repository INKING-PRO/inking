import { INK_METHODS, INK_RPC, inkLimit, proxyJsonRpc } from '@/server/rpc';

/**
 * POST /rpc-ink: read-only JSON-RPC to Ink mainnet itself, for market data that exists before INKING is deployed
 * (ETH price, Tydro rate, blocks). Single or batched, rate limited per caller.
 */
export async function POST(request: Request) {
  return proxyJsonRpc(request, { upstream: INK_RPC, methods: INK_METHODS, limit: inkLimit, maxBody: 64 * 1024 });
}
