import { baseDeployment, currentPlan, devOnly, finish, isAddress, prepare, verify, type DeployKind, type DeployNetwork } from '@/server/deploy';

/**
 * The owner's deploy page (development only, localhost only; 404 everywhere else).
 *   GET  /api/deploy?network=ink|fork            -> the plan kept on disk, if any
 *   POST /api/deploy { action: 'prepare', network, sender, owner, treasury, kind? }  -> simulate and keep the plan
 *        (kind 'direct2' adds the second Direct stack to the deployment already there; owner and treasury are its own)
 *   POST /api/deploy { action: 'finish', network }                          -> check the chain, save addresses, run checks
 *   POST /api/deploy { action: 'verify' }                                    -> publish sources on the Ink explorer
 * Nothing here signs or sends a transaction: the browser sends the planned ones through the owner's wallet.
 */
const net = (v: unknown): DeployNetwork | null => (v === 'ink' || v === 'fork' ? v : null);

/** The live site's indexer, read for the list of curves (Ink's RPC caps log queries at 1,000 blocks). */
const LIVE_INDEXER = 'https://inking.pro/idx';

/** Every Curve coin on Ink mainnet, as { token, curve, symbol }, paged from the live indexer. */
async function liveCurves() {
  const out: { token: string; curve: string; symbol: string }[] = [];
  for (let offset = 0; offset < 100_000; offset += 200) {
    const r = await fetch(`${LIVE_INDEXER}/tokens?mode=CURVE&limit=200&offset=${offset}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`The live indexer answered ${r.status}.`);
    const rows = (await r.json()) as { address: string; curve: string; symbol: string }[];
    for (const t of rows) if (isAddress(t.address) && isAddress(t.curve)) out.push({ token: t.address, curve: t.curve, symbol: String(t.symbol).slice(0, 12) });
    if (rows.length < 200) break;
  }
  return out;
}

export async function GET(request: Request) {
  const denied = devOnly(request);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  if (params.get('curves') === 'ink') {
    try {
      return Response.json({ curves: await liveCurves() });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 502 });
    }
  }
  const network = net(params.get('network'));
  if (!network) return Response.json({ error: 'network must be ink or fork' }, { status: 400 });
  const base = await baseDeployment(network);
  return Response.json({ plan: await currentPlan(network), base: base ? { factory: base.factory, direct2: !!base.direct2 } : null });
}

export async function POST(request: Request) {
  const denied = devOnly(request);
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const action = body?.action;
  try {
    if (action === 'prepare') {
      const network = net(body?.network);
      const { sender, owner, treasury } = body ?? {};
      const kind: DeployKind = body?.kind === 'direct2' ? 'direct2' : 'full';
      if (kind === 'direct2') {
        if (!network || !isAddress(sender)) return Response.json({ error: 'network and sender are required' }, { status: 400 });
        return Response.json({ plan: await prepare(network, sender, sender, sender, 'direct2') });
      }
      if (!network || !isAddress(sender) || !isAddress(owner) || !isAddress(treasury)) {
        return Response.json({ error: 'network, sender, owner and treasury are required' }, { status: 400 });
      }
      return Response.json({ plan: await prepare(network, sender, owner, treasury) });
    }
    if (action === 'finish') {
      const network = net(body?.network);
      if (!network) return Response.json({ error: 'network must be ink or fork' }, { status: 400 });
      return Response.json(await finish(network));
    }
    if (action === 'verify') return Response.json(await verify());
    return Response.json({ error: 'unknown action' }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
