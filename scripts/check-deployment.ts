// After a deploy: reads every INKING contract from the chain and checks they are wired to each other and to the
// official Ink contracts the way DeployKrak.s.sol intended. Reads only; needs no wallet.
//   npx tsx scripts/check-deployment.ts          (KRAK_NETWORK=ink for mainnet, default fork;
//                                                 KRAK_DEPLOYMENT_FILE=<json> to check another file)
// "fail" only on a concrete contradiction read from the chain; a read that does not answer is "unknown".
import { readFileSync } from 'node:fs';
import { createPublicClient, http, parseAbi, type Address } from 'viem';
import { getDeployment, inkMainnetAddresses, type KrakDeployment, type KrakNetworkName } from '@krakink/shared';
import { FORK_RPC } from '@krakink/shared/fork';

const network = (process.env.KRAK_NETWORK || 'fork') as KrakNetworkName;
// KRAK_DEPLOYMENT_FILE checks a given deployment JSON instead (the deploy page's rehearsal on the fork).
const d: KrakDeployment = process.env.KRAK_DEPLOYMENT_FILE
  ? (JSON.parse(readFileSync(process.env.KRAK_DEPLOYMENT_FILE, 'utf8')) as KrakDeployment)
  : getDeployment(network);
const rpc = process.env.KRAK_RPC || (network === 'fork' ? FORK_RPC : 'https://rpc-gel.inkonchain.com');
const client = createPublicClient({ transport: http(rpc) });

// Permission bits the hook address must carry (Uniswap v4 Hooks.sol): beforeInitialize, beforeSwap, afterSwap,
// beforeSwapReturnDelta, afterSwapReturnDelta. Same set as HOOK_FLAGS in DeployKrak.s.sol.
const HOOK_FLAGS = (1n << 13n) | (1n << 7n) | (1n << 6n) | (1n << 3n) | (1n << 2n);
const ALL_HOOK_MASK = (1n << 14n) - 1n;

const factoryAbi = parseAbi([
  'function owner() view returns (address)',
  'function pendingOwner() view returns (address)',
  'function treasury() view returns (address)',
  'function quoteAsset() view returns (address)',
  'function quoteUnit() view returns (uint256)',
  'function curveImplementation() view returns (address)',
  'function migrator() view returns (address)',
  'function tydroPool() view returns (address)',
  'function graduationThreshold() view returns (uint256)',
  'function minTrade() view returns (uint256)',
  'function launchFee() view returns (uint256)',
  'function yieldPaused() view returns (bool)',
]);
const hookAbi = parseAbi([
  'function poolManager() view returns (address)',
  'function quoteAsset() view returns (address)',
  'function stake() view returns (address)',
  'function migrator() view returns (address)',
  'function directLauncher() view returns (address)',
  'function factory() view returns (address)',
]);
const stakeAbi = parseAbi(['function hook() view returns (address)', 'function factory() view returns (address)']);
const migratorAbi = parseAbi([
  'function hook() view returns (address)',
  'function factory() view returns (address)',
  'function poolManager() view returns (address)',
  'function quoteAsset() view returns (address)',
]);
const directAbi = parseAbi([
  'function hook() view returns (address)',
  'function factory() view returns (address)',
  'function poolManager() view returns (address)',
  'function quoteAsset() view returns (address)',
  'function startMarketCap(uint8) view returns (uint256)',
]);

type Status = 'ok' | 'fail' | 'unknown' | 'note';
const rows: { name: string; status: Status; detail: string }[] = [];
const add = (name: string, status: Status, detail: string) => rows.push({ name, status, detail });
const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

async function read<T>(address: Address, abi: readonly unknown[], functionName: string, args: unknown[] = []): Promise<T | undefined> {
  try {
    return (await client.readContract({ address, abi: abi as never, functionName: functionName as never, args: args as never })) as T;
  } catch {
    return undefined;
  }
}

/** One wiring check: the value read must equal the expected one. */
async function expectEq(name: string, address: Address, abi: readonly unknown[], fn: string, want: string | bigint, args: unknown[] = []) {
  const got = await read<string | bigint>(address, abi, fn, args);
  if (got === undefined) return add(name, 'unknown', `${fn}() did not answer`);
  const ok = typeof want === 'bigint' ? got === want : same(String(got), want);
  add(name, ok ? 'ok' : 'fail', ok ? String(got) : `got ${got}, expected ${want}`);
}

const chainId = await client.getChainId().catch(() => 0);
if (chainId !== d.chainId) {
  console.error(`RPC ${rpc} answers chain ${chainId}, but the ${network} deployment is for chain ${d.chainId}.`);
  process.exit(1);
}

// 1. Our contracts exist.
const ours: [string, Address | undefined][] = [
  ['KrakFactory', d.factory],
  ['KrakCurve (implementation)', d.curveImplementation],
  ['KrakV4Migrator', d.migrator],
  ['KrakFlexStake', d.stake],
  ['KrakV4Hook', d.hook],
  ['KrakDirectLauncher', d.directLauncher],
  ...(d.direct2
    ? ([
        ['KrakDirectLauncher v2', d.direct2.directLauncher],
        ['KrakV4Hook v2', d.direct2.hook],
        ['KrakFlexStake v2', d.direct2.stake],
      ] as [string, Address][])
    : []),
];
for (const [name, a] of ours) {
  if (!a) {
    add(`${name}: code`, 'fail', 'missing from the deployment file');
    continue;
  }
  const code = await client.getCode({ address: a }).catch(() => null);
  add(`${name}: code`, code === null ? 'unknown' : code && code !== '0x' ? 'ok' : 'fail', a);
}

// 2. The official Ink contracts it points at are the ones in packages/shared (mainnet only; the fork has the same).
add('quote = official USDC', same(d.quote, inkMainnetAddresses.tokens.USDC.address) ? 'ok' : 'fail', d.quote);
add('poolManager = official Uniswap v4', same(d.poolManager, inkMainnetAddresses.uniswapV4.poolManager.address) ? 'ok' : 'fail', d.poolManager);
add('tydroPool = official Tydro pool', same(d.tydroPool, inkMainnetAddresses.tydro.pool.address) ? 'ok' : 'fail', d.tydroPool);

// 3. Hook address carries exactly its permission bits.
for (const [label, h] of [['hook', d.hook], ...(d.direct2 ? [['hook v2', d.direct2.hook]] : [])] as [string, Address][]) {
  const bits = BigInt(h) & ALL_HOOK_MASK;
  add(`${label} address permission bits`, bits === HOOK_FLAGS ? 'ok' : 'fail', `0x${bits.toString(16)} (want 0x${HOOK_FLAGS.toString(16)})`);
}

// 4. Factory settings.
await expectEq('factory.owner = deployment owner', d.factory, factoryAbi, 'owner', d.owner);
const pending = await read<string>(d.factory, factoryAbi, 'pendingOwner');
add('factory.pendingOwner empty', pending === undefined ? 'unknown' : /^0x0{40}$/i.test(pending) ? 'ok' : 'note', pending ?? '');
await expectEq('factory.treasury = deployment treasury', d.factory, factoryAbi, 'treasury', d.treasury);
await expectEq('factory.quoteAsset', d.factory, factoryAbi, 'quoteAsset', d.quote);
await expectEq('factory.quoteUnit = 1e6 (USDC)', d.factory, factoryAbi, 'quoteUnit', 1_000_000n);
await expectEq('factory.curveImplementation', d.factory, factoryAbi, 'curveImplementation', d.curveImplementation);
await expectEq('factory.migrator', d.factory, factoryAbi, 'migrator', d.migrator);
await expectEq('factory.tydroPool', d.factory, factoryAbi, 'tydroPool', d.tydroPool);
// The owner sets the crown target for new launches (1,000 to 100,000,000 USDC): shown, not judged.
for (const fn of ['graduationThreshold', 'minTrade', 'launchFee', 'yieldPaused'] as const) {
  const v = await read<bigint | boolean>(d.factory, factoryAbi, fn);
  add(`factory.${fn}`, v === undefined ? 'unknown' : 'note', String(v));
}

// 5. Hook wiring.
await expectEq('hook.poolManager', d.hook, hookAbi, 'poolManager', d.poolManager);
await expectEq('hook.quoteAsset', d.hook, hookAbi, 'quoteAsset', d.quote);
await expectEq('hook.stake', d.hook, hookAbi, 'stake', d.stake);
await expectEq('hook.migrator', d.hook, hookAbi, 'migrator', d.migrator);
await expectEq('hook.factory', d.hook, hookAbi, 'factory', d.factory);
if (d.directLauncher) await expectEq('hook.directLauncher', d.hook, hookAbi, 'directLauncher', d.directLauncher);

// 6. One-time wiring done by the deploy script (stake.setHook, migrator.initialize, direct.initialize).
await expectEq('stake.hook', d.stake, stakeAbi, 'hook', d.hook);
await expectEq('stake.factory', d.stake, stakeAbi, 'factory', d.factory);
await expectEq('migrator.hook', d.migrator, migratorAbi, 'hook', d.hook);
await expectEq('migrator.factory', d.migrator, migratorAbi, 'factory', d.factory);
await expectEq('migrator.poolManager', d.migrator, migratorAbi, 'poolManager', d.poolManager);
await expectEq('migrator.quoteAsset', d.migrator, migratorAbi, 'quoteAsset', d.quote);
if (d.directLauncher) {
  await expectEq('direct.hook', d.directLauncher, directAbi, 'hook', d.hook);
  await expectEq('direct.factory', d.directLauncher, directAbi, 'factory', d.factory);
  await expectEq('direct.poolManager', d.directLauncher, directAbi, 'poolManager', d.poolManager);
  await expectEq('direct.quoteAsset', d.directLauncher, directAbi, 'quoteAsset', d.quote);
  // The first launcher on Ink mainnet opens at $10K / $15K / $25K; one built from today's source at $3K / $5K / $10K.
  const tiers = await Promise.all([0, 1, 2].map((i) => read<bigint>(d.directLauncher!, directAbi, 'startMarketCap', [i])));
  add('direct tiers', tiers.some((t) => t === undefined) ? 'unknown' : 'note', tiers.map((t) => `$${Number((t ?? 0n) / 1_000_000n).toLocaleString('en-US')}`).join(' / '));
}

// 6b. The second Direct stack: its own hook and staking, on the same factory, no migrator, $3K / $5K / $10K.
if (d.direct2) {
  const v2 = d.direct2;
  await expectEq('direct v2.hook', v2.directLauncher, directAbi, 'hook', v2.hook);
  await expectEq('direct v2.factory', v2.directLauncher, directAbi, 'factory', d.factory);
  await expectEq('direct v2.poolManager', v2.directLauncher, directAbi, 'poolManager', d.poolManager);
  await expectEq('direct v2.quoteAsset', v2.directLauncher, directAbi, 'quoteAsset', d.quote);
  await expectEq('direct v2 tier $3K', v2.directLauncher, directAbi, 'startMarketCap', 3_000_000_000n, [0]);
  await expectEq('direct v2 tier $5K', v2.directLauncher, directAbi, 'startMarketCap', 5_000_000_000n, [1]);
  await expectEq('direct v2 tier $10K', v2.directLauncher, directAbi, 'startMarketCap', 10_000_000_000n, [2]);
  await expectEq('hook v2.poolManager', v2.hook, hookAbi, 'poolManager', d.poolManager);
  await expectEq('hook v2.quoteAsset', v2.hook, hookAbi, 'quoteAsset', d.quote);
  await expectEq('hook v2.stake', v2.hook, hookAbi, 'stake', v2.stake);
  await expectEq('hook v2.migrator = none', v2.hook, hookAbi, 'migrator', '0x0000000000000000000000000000000000000000');
  await expectEq('hook v2.factory', v2.hook, hookAbi, 'factory', d.factory);
  await expectEq('hook v2.directLauncher', v2.hook, hookAbi, 'directLauncher', v2.directLauncher);
  await expectEq('stake v2.hook', v2.stake, stakeAbi, 'hook', v2.hook);
  await expectEq('stake v2.factory', v2.stake, stakeAbi, 'factory', d.factory);
}

// 7. On mainnet the admin should be a contract (a Safe), not a plain wallet.
if (network === 'ink') {
  // A plain wallet is allowed (owner's choice until a Safe exists); it is only noted.
  const code = await client.getCode({ address: d.owner }).catch(() => null);
  add('owner is a contract (Safe)', code === null ? 'unknown' : code && code !== '0x' ? 'ok' : 'note', code && code !== '0x' ? d.owner : `${d.owner} is a plain wallet`);
}

const width = Math.max(...rows.map((r) => r.name.length));
for (const r of rows) console.log(`${r.status.toUpperCase().padEnd(8)}${r.name.padEnd(width + 2)}${r.detail}`);
const fails = rows.filter((r) => r.status === 'fail').length;
const unknown = rows.filter((r) => r.status === 'unknown').length;
console.log(`\n${network} (chain ${chainId}): ${rows.length} checks, ${fails} fail, ${unknown} unknown.`);
console.log(fails === 0 && unknown === 0 ? 'ALL CHECKS PASSED' : fails > 0 ? 'CHECKS FAILED' : 'SOME CHECKS COULD NOT BE READ');
process.exit(fails > 0 ? 1 : 0);
