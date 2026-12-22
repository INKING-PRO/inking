// Server code only: the JSON-RPC proxies behind /rpc and /rpc-ink, and where the indexer lives.
import { clientIp, rateLimiter, readBody } from './http';

/** fork (local anvil fork of Ink, default) | ink (mainnet, once deployed). Same switch as the browser's. */
// Unset means the local fork only in development; a production server with no network named never allows the fork's
// unsigned-transaction methods (src/lib/net.ts refuses to start such a build anyway).
export const IS_FORK = process.env.NEXT_PUBLIC_KRAK_NETWORK ? process.env.NEXT_PUBLIC_KRAK_NETWORK === 'fork' : process.env.NODE_ENV !== 'production';
/** The app's chain: the local fork in dev, Ink mainnet in production. Empty settings count as unset. */
export const CHAIN_RPC = process.env.KRAK_RPC || (IS_FORK ? 'http://127.0.0.1:5045' : 'https://rpc-gel.inkonchain.com');
/** Ink mainnet itself, for market data that exists before INKING is deployed (ETH price, Tydro rate, blocks). */
export const INK_RPC = process.env.INK_RPC || 'https://rpc-gel.inkonchain.com';
export const INDEXER = process.env.KRAK_INDEXER || 'http://127.0.0.1:5010';

/** Reads, plus what viem needs around a transaction (estimates, fees, receipts). */
const READ = [
  'eth_chainId',
  'eth_blockNumber',
  'eth_call',
  'eth_estimateGas',
  'eth_getBalance',
  'eth_getBlockByNumber',
  'eth_getBlockByHash',
  'eth_getCode',
  'eth_getLogs',
  'eth_getTransactionByHash',
  'eth_getTransactionReceipt',
  'eth_getTransactionCount',
  'eth_gasPrice',
  'eth_maxPriorityFeePerGas',
  'eth_feeHistory',
  'net_version',
];

/**
 * /rpc: reads and signed transactions. On the local fork also the unlocked-account calls of anvil's test wallets
 * (eth_accounts, eth_sendTransaction), which only exist there.
 */
export const CHAIN_METHODS = new Set([...READ, 'eth_sendRawTransaction', ...(IS_FORK ? ['eth_accounts', 'eth_sendTransaction'] : [])]);
/** /rpc-ink: the web only reads market data from Ink mainnet, so nothing can be sent through it. */
export const INK_METHODS = new Set(READ);
/** Node control and test-chain cheats, refused whatever the lists above say. */
const NEVER = /^(anvil|evm|hardhat|debug|admin|personal|txpool)_/;

const MAX_BATCH = 100;
/** Calls per minute per caller (a batch counts each call). */
const PER_MINUTE = Number(process.env.INKING_RPC_PER_MIN || 1200);

type Call = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
const rpcError = (id: unknown, code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

/** One limiter per proxy, so a page heavy on one cannot starve the other. */
export const chainLimit = rateLimiter({ max: PER_MINUTE, windowMs: 60_000 });
export const inkLimit = rateLimiter({ max: PER_MINUTE, windowMs: 60_000 });

/**
 * Forwards a single or batched JSON-RPC body to `upstream`. Calls outside `methods` are answered here with a
 * JSON-RPC error (in their place in a batch) and never reach the node.
 */
export async function proxyJsonRpc(
  request: Request,
  o: { upstream: string; methods: Set<string>; limit: (key: string, weight: number) => boolean; maxBody: number },
): Promise<Response> {
  const bytes = await readBody(request, o.maxBody);
  if (!bytes) return Response.json(rpcError(null, -32600, 'Request too large'), { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return Response.json(rpcError(null, -32700, 'Parse error'), { status: 400 });
  }
  const batch = Array.isArray(body);
  const calls = (batch ? body : [body]) as Call[];
  if (calls.length === 0 || calls.length > MAX_BATCH || calls.some((c) => !c || typeof c !== 'object' || typeof c.method !== 'string')) {
    return Response.json(rpcError(null, -32600, 'Invalid request'), { status: 400 });
  }
  if (!o.limit(clientIp(request), calls.length)) {
    const busy = (c: Call) => rpcError(c.id, -32005, 'Too many requests, slow down');
    return Response.json(batch ? calls.map(busy) : busy(calls[0]!), { status: 429, headers: { 'Retry-After': '60' } });
  }

  const allowed = (c: Call) => !NEVER.test(c.method as string) && o.methods.has(c.method as string);
  const refuse = (c: Call) => rpcError(c.id, -32601, `Method ${String(c.method)} is not available here`);
  const pass = calls.filter(allowed);
  if (pass.length === 0) return Response.json(batch ? calls.map(refuse) : refuse(calls[0]!));

  let upstream: Response;
  try {
    upstream = await fetch(o.upstream, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(batch ? pass : pass[0]),
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return Response.json(batch ? calls.map((c) => rpcError(c.id, -32603, 'Chain RPC unavailable')) : rpcError(calls[0]!.id, -32603, 'Chain RPC unavailable'), {
      status: 502,
    });
  }
  // A single allowed call: the node's answer as it is.
  if (!batch) return new Response(await upstream.text(), { status: upstream.status, headers: { 'Content-Type': 'application/json' } });

  // A batch: answers back in request order, a refusal in place of each call that was not sent.
  const answers: unknown = await upstream.json().catch(() => null);
  if (!Array.isArray(answers)) return Response.json(answers ?? rpcError(null, -32603, 'Bad answer from the chain RPC'), { status: upstream.ok ? 200 : 502 });
  const byId = new Map((answers as Call[]).map((a) => [JSON.stringify(a?.id ?? null), a]));
  return Response.json(calls.map((c) => (allowed(c) ? (byId.get(JSON.stringify(c.id ?? null)) ?? rpcError(c.id, -32603, 'No answer from the chain RPC')) : refuse(c))));
}
