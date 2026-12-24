// Server code only, development only: the owner's deploy page (/deploy) runs on this PC and asks Foundry here to
// simulate DeployKrak.s.sol for the owner's wallet. The browser then sends exactly those transactions through the
// owner's own wallet (Rabby), so no key ever reaches this server. Never available in production or from another host.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type DeployNetwork = 'ink' | 'fork';
/** full = the whole stack (DeployKrak.s.sol); direct2 = a second Direct stack beside an existing one (DeployDirectV2.s.sol). */
export type DeployKind = 'full' | 'direct2';

export const NETWORKS: Record<DeployNetwork, { chainId: number; rpc: string; explorer: string | null }> = {
  ink: { chainId: 57073, rpc: process.env.KRAK_DEPLOY_RPC || 'https://rpc-gel.inkonchain.com', explorer: 'https://explorer.inkonchain.com' },
  // Rehearsal on the local fork of Ink: same script, same transactions, an anvil test account instead of Rabby.
  fork: { chainId: 31337, rpc: 'http://127.0.0.1:5045', explorer: null },
};

// The monorepo, seen from apps/web (where `next dev` runs). Built at run time, so the build must not trace it.
const ROOT = join(/*turbopackIgnore: true*/ process.cwd(), '..', '..');
export const CONTRACTS = join(/*turbopackIgnore: true*/ ROOT, 'packages', 'contracts');
const SHARED_INK = join(/*turbopackIgnore: true*/ ROOT, 'packages', 'shared', 'src', 'deployments', 'ink.json');
const SHARED_FORK = join(/*turbopackIgnore: true*/ ROOT, 'packages', 'shared', 'src', 'deployments', 'fork.json');
const FORGE = join(/*turbopackIgnore: true*/ homedir(), '.foundry', 'bin', process.platform === 'win32' ? 'forge.exe' : 'forge');

/** The plan for one wallet: the simulated transactions, in order, from a known starting nonce. */
export type PlannedTx = {
  label: string;
  kind: 'CREATE' | 'CREATE2' | 'CALL';
  contractName: string;
  /** The contract this step creates or calls. */
  address: `0x${string}`;
  to: `0x${string}` | null;
  data: `0x${string}`;
  value: string;
  gas: string;
  nonce: number;
  arguments: string[] | null;
};
export type Plan = {
  network: DeployNetwork;
  /** Missing in plans saved before Direct v2: those are 'full'. */
  kind?: DeployKind;
  chainId: number;
  sender: `0x${string}`;
  startNonce: number;
  owner: `0x${string}`;
  treasury: `0x${string}`;
  txs: PlannedTx[];
  deployment: Record<string, string | number>;
  estimate: string;
  preparedAt: number;
};

const ADDR = /^0x[0-9a-fA-F]{40}$/;
export const isAddress = (a: unknown): a is `0x${string}` => typeof a === 'string' && ADDR.test(a);

/** 404 unless this is the dev server and the request came to localhost (not a phone on the Wi-Fi, not production). */
export function devOnly(request: Request): Response | null {
  const host = (request.headers.get('host') ?? '').toLowerCase();
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  if (process.env.NODE_ENV === 'production' || !local) return Response.json({ error: 'not found' }, { status: 404 });
  return null;
}

const pendingFile = (chainId: number) => join(/*turbopackIgnore: true*/ CONTRACTS, 'deployments', `pending-${chainId}.json`);

function run(cmd: string, args: string[], env: Record<string, string>, cwd: string, timeoutMs: number): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, windowsHide: true });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, out });
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: 1, out: String(e) });
    });
  });
}

async function rpc<T>(url: string, method: string, params: unknown[]): Promise<T> {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = (await r.json()) as { result?: T; error?: { message: string } };
  if (j.error) throw new Error(j.error.message);
  return j.result as T;
}

/** The deployment the web reads for `network` (ink.json, or the fork's fork.json), or null when there is none. */
export async function baseDeployment(network: DeployNetwork): Promise<Record<string, unknown> | null> {
  try {
    const d = JSON.parse(await readFile(network === 'ink' ? SHARED_INK : SHARED_FORK, 'utf8')) as Record<string, unknown>;
    return d.chainId === NETWORKS[network].chainId && isAddress(d.factory) ? d : null;
  } catch {
    return null;
  }
}

const LABELS: Record<string, string> = {
  KrakCurve: 'Curve template',
  KrakV4Migrator: 'Migrator (moves a crowned coin to Uniswap)',
  KrakFactory: 'Factory (Curve launches)',
  KrakFlexStake: 'Staking',
  KrakDirectLauncher: 'Direct launcher',
  KrakV4Hook: 'Uniswap v4 hook (mined address)',
};

let busy = false;

/**
 * Simulates a deploy for `sender` on the chosen network (no transaction is sent) and keeps the plan. `full` deploys the
 * whole stack for `owner` and `treasury`; `direct2` adds the second Direct stack to the deployment the web already
 * reads (its factory keeps its owner and treasury, so those two are taken from it).
 */
export async function prepare(
  network: DeployNetwork,
  sender: `0x${string}`,
  owner: `0x${string}`,
  treasury: `0x${string}`,
  kind: DeployKind = 'full',
): Promise<Plan> {
  if (busy) throw new Error('A simulation is already running. Wait for it to finish.');
  busy = true;
  try {
    const net = NETWORKS[network];
    const chainId = parseInt(await rpc<string>(net.rpc, 'eth_chainId', []), 16);
    if (chainId !== net.chainId) throw new Error(`${net.rpc} is chain ${chainId}, expected ${net.chainId}.`);
    const startNonce = parseInt(await rpc<string>(net.rpc, 'eth_getTransactionCount', [sender, 'latest']), 16);
    const out = `deployments/plan-${chainId}.json`;
    let script = 'DeployKrak.s.sol';
    let env: Record<string, string> = { KRAK_OWNER: owner, KRAK_TREASURY: treasury, KRAK_OUT: out };
    if (kind === 'direct2') {
      const base = await baseDeployment(network);
      if (!base) throw new Error('There is no deployment to add Direct v2 to on this network.');
      if (base.direct2) throw new Error('This deployment already has Direct v2.');
      script = 'DeployDirectV2.s.sol';
      env = { KRAK_FACTORY: String(base.factory), KRAK_POOL_MANAGER: String(base.poolManager), KRAK_OUT: out };
      owner = base.owner as `0x${string}`;
      treasury = base.treasury as `0x${string}`;
    }
    const res = await run(FORGE, ['script', `script/${script}`, '--rpc-url', net.rpc, '--sender', sender], env, CONTRACTS, 15 * 60_000);
    if (res.code !== 0) throw new Error(`Simulation failed:\n${res.out.slice(-3000)}`);
    const dry = JSON.parse(await readFile(join(/*turbopackIgnore: true*/ CONTRACTS, 'broadcast', script, String(chainId), 'dry-run', 'run-latest.json'), 'utf8')) as {
      transactions: {
        transactionType: 'CREATE' | 'CREATE2' | 'CALL';
        contractName: string;
        contractAddress: string;
        function: string | null;
        arguments: string[] | null;
        transaction: { to: string | null; input: string; value: string; gas: string; nonce: string; from: string };
      }[];
    };
    const outFile = join(/*turbopackIgnore: true*/ CONTRACTS, out);
    const deployment = JSON.parse(await readFile(outFile, 'utf8')) as Record<string, string | number>;
    await rm(outFile, { force: true });
    const txs: PlannedTx[] = dry.transactions.map((t) => {
      if (t.transaction.from.toLowerCase() !== sender.toLowerCase()) throw new Error('The simulation used a different sender.');
      return {
        label: t.transactionType === 'CALL' ? `${LABELS[t.contractName] ?? t.contractName}: ${t.function}` : `Deploy ${LABELS[t.contractName] ?? t.contractName}`,
        kind: t.transactionType,
        contractName: t.contractName,
        address: t.contractAddress.toLowerCase() as `0x${string}`,
        to: t.transaction.to ? (t.transaction.to.toLowerCase() as `0x${string}`) : null,
        data: t.transaction.input as `0x${string}`,
        value: t.transaction.value,
        gas: t.transaction.gas,
        nonce: parseInt(t.transaction.nonce, 16),
        arguments: t.arguments,
      };
    });
    if (txs[0]?.nonce !== startNonce || txs.some((t, i) => t.nonce !== startNonce + i)) throw new Error('The simulated nonces do not follow the wallet nonce. Try again.');
    const estimate = /Estimated amount required: ([0-9.]+ ETH)/.exec(res.out)?.[1] ?? '';
    const plan: Plan = { network, kind, chainId, sender, startNonce, owner, treasury, txs, deployment, estimate, preparedAt: Date.now() };
    await mkdir(join(/*turbopackIgnore: true*/ CONTRACTS, 'deployments'), { recursive: true });
    await writeFile(pendingFile(chainId), JSON.stringify(plan, null, 2));
    return plan;
  } finally {
    busy = false;
  }
}

/** After the browser sent every step: checks the chain matches the plan, saves the addresses, runs the wiring checks. */
export async function finish(network: DeployNetwork): Promise<{ ok: boolean; saved: string; checks: string }> {
  const net = NETWORKS[network];
  const plan = JSON.parse(await readFile(pendingFile(net.chainId), 'utf8')) as Plan;
  // The public RPC sits behind a balancer and a node can lag a block behind the receipt the browser just saw:
  // read again for up to a minute before calling anything missing.
  const settle = async <T>(read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> => {
    let v = await read();
    for (let tries = 0; !ok(v) && tries < 20; tries++) {
      await new Promise((r) => setTimeout(r, 3000));
      v = await read();
    }
    return v;
  };
  const want = plan.startNonce + plan.txs.length;
  const nonce = await settle(async () => parseInt(await rpc<string>(net.rpc, 'eth_getTransactionCount', [plan.sender, 'latest']), 16), (n) => n >= want);
  if (nonce < want) throw new Error(`Only ${nonce - plan.startNonce} of ${plan.txs.length} steps are on the chain yet.`);
  for (const t of plan.txs.filter((x) => x.kind !== 'CALL')) {
    const code = await settle(() => rpc<string>(net.rpc, 'eth_getCode', [t.address, 'latest']), (c) => !!c && c !== '0x');
    if (!code || code === '0x') throw new Error(`${t.contractName} has no code at ${t.address}.`);
  }
  // Direct v2 joins the deployment it was added to, under `direct2`; a full deploy is the whole file.
  let full: Record<string, unknown> = plan.deployment;
  if (plan.kind === 'direct2') {
    const base = await baseDeployment(network);
    if (!base) throw new Error('The deployment Direct v2 was added to is missing.');
    full = { ...base, direct2: plan.deployment };
  }
  const json = JSON.stringify(full, null, 2) + '\n';
  // Mainnet: the file the web, the indexer and the server package read. Rehearsal: a separate file, never fork.json.
  const saved = network === 'ink' ? SHARED_INK : join(/*turbopackIgnore: true*/ CONTRACTS, 'deployments', 'rehearsal-31337.json');
  await writeFile(saved, json);
  if (network === 'ink') await writeFile(join(/*turbopackIgnore: true*/ CONTRACTS, 'deployments', '57073.json'), json);
  // Node itself runs tsx's CLI: on Windows Node refuses to spawn npx.cmd without a shell.
  const tsx = join(/*turbopackIgnore: true*/ ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const res = await run(
    process.execPath,
    [tsx, 'scripts/check-deployment.ts'],
    { KRAK_NETWORK: network, KRAK_RPC: net.rpc, KRAK_DEPLOYMENT_FILE: saved },
    ROOT,
    5 * 60_000,
  );
  return { ok: res.code === 0 && res.out.includes('ALL CHECKS PASSED'), saved, checks: res.out };
}

/** The deployed code's constructor arguments: the creation input minus the compiled bytecode (and the CREATE2 salt). */
async function constructorArgs(t: PlannedTx): Promise<string> {
  const art = JSON.parse(await readFile(join(/*turbopackIgnore: true*/ CONTRACTS, 'out', `${t.contractName}.sol`, `${t.contractName}.json`), 'utf8')) as { bytecode: { object: string } };
  const code = art.bytecode.object.replace(/^0x/, '').toLowerCase();
  const input = t.data.replace(/^0x/, '').toLowerCase();
  const body = t.kind === 'CREATE2' ? input.slice(64) : input;
  if (!body.startsWith(code)) throw new Error(`${t.contractName}: the compiled bytecode is not the one that was deployed (rebuild with the same settings).`);
  return body.slice(code.length);
}

/**
 * Publishes the source of every deployed contract. Mainnet only. Goes through Sourcify (an exact match of creation
 * and runtime code), which the Ink explorer then shows as verified: the explorer's own verification API refused
 * most submissions with "Too many requests" during the 2026-12-22 deploy, while Sourcify took all of them.
 */
export async function verify(): Promise<{ ok: boolean; log: string }> {
  const net = NETWORKS.ink;
  const plan = JSON.parse(await readFile(pendingFile(net.chainId), 'utf8')) as Plan;
  let log = '';
  let ok = true;
  for (const t of plan.txs.filter((x) => x.kind !== 'CALL')) {
    await constructorArgs(t); // refuses when the compiled bytecode is not the deployed one
    const res = await run(
      FORGE,
      ['verify-contract', t.address, `src/${t.contractName}.sol:${t.contractName}`, '--chain', String(net.chainId), '--verifier', 'sourcify', '--watch'],
      {},
      CONTRACTS,
      10 * 60_000,
    );
    const done = res.code === 0 || /already verified|already partially verified/i.test(res.out);
    ok &&= done;
    log += `== ${t.contractName} ${t.address}: ${done ? 'verified' : 'FAILED'}
${res.out.slice(-600)}
`;
    await new Promise((r) => setTimeout(r, 5000));
  }
  return { ok, log };
}

/** The plan kept on disk for this network, if any (the page resumes from it after a reload). */
export async function currentPlan(network: DeployNetwork): Promise<Plan | null> {
  const f = pendingFile(NETWORKS[network].chainId);
  if (!existsSync(f)) return null;
  return JSON.parse(await readFile(f, 'utf8')) as Plan;
}
