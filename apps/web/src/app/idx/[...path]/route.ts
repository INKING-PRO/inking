import { INDEXER } from '@/server/rpc';

/** The indexer's REST routes the web reads. Everything else it serves (GraphQL, metrics, status) stays private. */
const ROUTES = new Set(['tokens', 'stats', 'trades', 'holders', 'series', 'stakes', 'reserve', 'leaderboard', 'portfolio', 'claims', 'ready']);
/** Routes that also take one address: /tokens/0x…, /holders/0x…, /portfolio/0x…, /claims/0x… */
const WITH_ADDRESS = new Set(['tokens', 'holders', 'portfolio', 'claims']);
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** GET /idx/<route>[/<address>]?… -> the same path on the indexer, query string as sent. */
export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const [route, address, ...rest] = path;
  const ok = !!route && ROUTES.has(route) && rest.length === 0 && (address === undefined || (WITH_ADDRESS.has(route) && ADDRESS_RE.test(address)));
  if (!ok) return Response.json({ error: 'not found' }, { status: 404 });
  const { search } = new URL(request.url);
  let r: Response;
  try {
    r = await fetch(`${INDEXER}/${route}${address ? `/${address}` : ''}${search}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
  } catch {
    return Response.json({ error: 'The indexer is not reachable right now.' }, { status: 502 });
  }
  return new Response(r.body, {
    status: r.status,
    headers: { 'Content-Type': r.headers.get('content-type') ?? 'application/json', 'Cache-Control': 'no-store' },
  });
}
