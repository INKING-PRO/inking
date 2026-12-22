import { CHAIN_METHODS, CHAIN_RPC, chainLimit, proxyJsonRpc } from '@/server/rpc';

/**
 * POST /rpc: JSON-RPC to the app's chain (the local fork in dev, Ink mainnet in production) for the browser's
 * wagmi client. Single or batched; only the methods in CHAIN_METHODS pass, rate limited per caller.
 */
export async function POST(request: Request) {
  return proxyJsonRpc(request, { upstream: CHAIN_RPC, methods: CHAIN_METHODS, limit: chainLimit, maxBody: 512 * 1024 });
}
