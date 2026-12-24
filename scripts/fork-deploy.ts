// Local Ink mainnet fork: deploys KrakINK and funds the anvil test accounts with USDC.
//   1. start the fork:   preview_start "krakink-anvil"  (or: anvil --fork-url https://rpc-gel.inkonchain.com
//                        --chain-id 31337 --port 5045)
//   2. npm run fork:deploy
// Uses anvil's public test account #0 (well-known dev key, local only) as deployer, owner and treasury.
// Writes packages/shared/src/deployments/fork.json, which the indexer and the web read.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createTestClient, createPublicClient, http, parseAbi, parseUnits, publicActions, walletActions } from 'viem';
import { inkMainnetAddresses } from '@krakink/shared';
import { forkChain, FORK_RPC, ANVIL_ACCOUNTS } from '@krakink/shared/fork';

const root = join(import.meta.dirname, '..');
const contracts = join(root, 'packages', 'contracts');
const forge = join(homedir(), '.foundry', 'bin', process.platform === 'win32' ? 'forge.exe' : 'forge');
const DEPLOYER_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'; // anvil #0 (public test key)

const pub = createPublicClient({ chain: forkChain, transport: http(FORK_RPC) });
const id = await pub.getChainId().catch(() => 0);
if (id !== forkChain.id) {
  console.error(`Fork tidak jalan di ${FORK_RPC} (chainId ${id}). Jalankan anvil dulu (preview_start "krakink-anvil").`);
  process.exit(1);
}

console.log('Deploy KrakINK ke fork...');
const out = join(contracts, 'deployments', 'fork.json');
const r = spawnSync(
  forge,
  ['script', 'script/DeployKrak.s.sol', '--rpc-url', FORK_RPC, '--broadcast', '--private-key', DEPLOYER_KEY, '--slow'],
  { cwd: contracts, stdio: 'inherit', env: { ...process.env, KRAK_OUT: 'deployments/fork.json' } },
);
if (r.status !== 0) process.exit(r.status ?? 1);

// The second Direct stack ($3K / $5K / $10K, own hook and staking) beside the first, as on Ink mainnet.
console.log('Deploy Direct v2 ke fork...');
const full = JSON.parse(readFileSync(out, 'utf8')) as Record<string, unknown>;
const out2 = join(contracts, 'deployments', 'fork-direct2.json');
const r2 = spawnSync(
  forge,
  ['script', 'script/DeployDirectV2.s.sol', '--rpc-url', FORK_RPC, '--broadcast', '--private-key', DEPLOYER_KEY, '--slow'],
  {
    cwd: contracts,
    stdio: 'inherit',
    env: { ...process.env, KRAK_FACTORY: String(full.factory), KRAK_POOL_MANAGER: String(full.poolManager), KRAK_OUT: 'deployments/fork-direct2.json' },
  },
);
if (r2.status !== 0) process.exit(r2.status ?? 1);
full.direct2 = JSON.parse(readFileSync(out2, 'utf8'));
rmSync(out2, { force: true });
const json = JSON.stringify(full, null, 2) + '\n';
writeFileSync(out, json);
const target = join(root, 'packages', 'shared', 'src', 'deployments');
mkdirSync(target, { recursive: true });
writeFileSync(join(target, 'fork.json'), json);

// Fund test accounts with real (forked) USDC, taken from Tydro's aUSDC contract which holds the liquidity.
const test = createTestClient({ chain: forkChain, mode: 'anvil', transport: http(FORK_RPC) })
  .extend(publicActions)
  .extend(walletActions);
const usdc = inkMainnetAddresses.tokens.USDC.address;
const aUsdc = await test.readContract({
  address: inkMainnetAddresses.tydro.pool.address,
  abi: parseAbi(['function getReserveAToken(address) view returns (address)']),
  functionName: 'getReserveAToken',
  args: [usdc],
});
await test.impersonateAccount({ address: aUsdc });
await test.setBalance({ address: aUsdc, value: parseUnits('1', 18) });
const erc20 = parseAbi(['function transfer(address,uint256) returns (bool)', 'function balanceOf(address) view returns (uint256)']);
for (const a of ANVIL_ACCOUNTS) {
  const hash = await test.writeContract({ account: aUsdc, address: usdc, abi: erc20, functionName: 'transfer', args: [a, parseUnits('200000', 6)] });
  await test.waitForTransactionReceipt({ hash });
}
await test.stopImpersonatingAccount({ address: aUsdc });
for (const a of ANVIL_ACCOUNTS) {
  const bal = await test.readContract({ address: usdc, abi: erc20, functionName: 'balanceOf', args: [a] });
  console.log(`${a}  USDC ${Number(bal) / 1e6}`);
}
console.log(`Selesai. Alamat: packages/shared/src/deployments/fork.json`);
