import { currentPlan, devOnly, finish, isAddress, prepare, verify, type DeployNetwork } from '@/server/deploy';

/**
 * The owner's deploy page (development only, localhost only; 404 everywhere else).
 *   GET  /api/deploy?network=ink|fork            -> the plan kept on disk, if any
 *   POST /api/deploy { action: 'prepare', network, sender, owner, treasury }  -> simulate and keep the plan
 *   POST /api/deploy { action: 'finish', network }                          -> check the chain, save addresses, run checks
 *   POST /api/deploy { action: 'verify' }                                    -> publish sources on the Ink explorer
 * Nothing here signs or sends a transaction: the browser sends the planned ones through the owner's wallet.
 */
const net = (v: unknown): DeployNetwork | null => (v === 'ink' || v === 'fork' ? v : null);

export async function GET(request: Request) {
  const denied = devOnly(request);
  if (denied) return denied;
  const network = net(new URL(request.url).searchParams.get('network'));
  if (!network) return Response.json({ error: 'network must be ink or fork' }, { status: 400 });
  return Response.json({ plan: await currentPlan(network) });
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
