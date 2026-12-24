// End-to-end on the local Ink fork with the REAL USDC, Tydro, Uniswap v4 PoolManager, Universal Router and Permit2:
// launch (with dev-buy) -> curve buys/sells -> yield harvest -> graduation + migration -> v4 buy & sell through the
// official Universal Router (same calldata builder the web uses) -> staking -> creator / protocol / staker claims.
// Then checks the indexer API saw it all.
//   needs: fork running + `npm run fork:deploy` + indexer (`npm run indexer`), then `npm run e2e:fork`
import {
  createTestClient,
  erc20Abi,
  http,
  maxUint160,
  maxUint256,
  parseEventLogs,
  parseUnits,
  publicActions,
  walletActions,
  type Abi,
  type Address,
} from 'viem';
import {
  encodeExactInSingle,
  getDeployment,
  inkMainnetAddresses,
  krakCurveAbi,
  krakDirectLauncherAbi,
  krakFactoryAbi,
  krakFlexStakeAbi,
  krakPoolKey,
  krakV4HookAbi,
  permit2Abi,
  universalRouterAbi,
  v4QuoterAbi,
} from '@krakink/shared';
import { ANVIL_ACCOUNTS, FORK_RPC, forkChain } from '@krakink/shared/fork';

const d = getDeployment('fork');
const c = createTestClient({ chain: forkChain, mode: 'anvil', transport: http(FORK_RPC) })
  .extend(publicActions)
  .extend(walletActions);
const [deployer, creator, alice, bob] = ANVIL_ACCOUNTS;
const UR = inkMainnetAddresses.uniswapV4.universalRouter.address;
const PERMIT2 = inkMainnetAddresses.uniswapV4.permit2.address;
const QUOTER = inkMainnetAddresses.uniswapV4.v4Quoter.address;
const U = 10n ** 6n;
const API = process.env.KRAK_INDEXER || 'http://127.0.0.1:5010';

let failures = 0;
function check(ok: boolean, what: string) {
  console.log(`${ok ? 'OK   ' : 'GAGAL'} ${what}`);
  if (!ok) failures++;
}

async function send(from: Address, address: Address, abi: Abi, functionName: string, args: readonly unknown[] = [], gas?: bigint) {
  const { request } = await c.simulateContract({ account: from, address, abi, functionName, args });
  // Same 30% headroom as the web: Tydro calls inside try/catch must not run out of gas (see docs/FASE3.md).
  const limit = gas ?? ((await c.estimateContractGas({ account: from, address, abi, functionName, args })) * 13n) / 10n;
  const hash = await c.writeContract({ ...request, gas: limit });
  const r = await c.waitForTransactionReceipt({ hash });
  if (r.status !== 'success') throw new Error(`${functionName} reverted`);
  return r;
}

const bal = (token: Address, who: Address) =>
  c.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [who] });

// Amounts follow the factory's crown target (the owner can change it for new launches): a dev-buy of 1% of it
// stays under the 5% cap, alice's buy is a fifth of it, and bob's 160% always finishes the curve.
const target = (await c.readContract({ address: d.factory, abi: krakFactoryAbi, functionName: 'graduationThreshold' })) as bigint;
const devBuy = target / 100n;

// 1. Launch with a dev-buy (under the 5% cap).
await send(creator, d.quote, erc20Abi, 'approve', [d.factory, devBuy]);
const launch = await send(creator, d.factory, krakFactoryAbi as Abi, 'launchToken', [
  { name: 'E2E Kraken', symbol: 'E2E', metadataURI: 'ipfs://e2e', initialBuyAmount: devBuy },
]);
const [ev] = parseEventLogs({ abi: krakFactoryAbi, eventName: 'TokenLaunched', logs: launch.logs });
const token = ev.args.token;
const curve = ev.args.curve;
check((await bal(token, creator)) > 0n, `launch + dev-buy at a $${Number(target) / 1e6} crown target (token ${token})`);

// 2. Curve trading: alice buys, sells part.
await send(alice, d.quote, erc20Abi, 'approve', [curve, maxUint256]);
await send(alice, curve, krakCurveAbi as Abi, 'buy', [target / 5n, 0n]);
const aliceTokens = await bal(token, alice);
await send(alice, token, erc20Abi, 'approve', [curve, maxUint256]);
await send(alice, curve, krakCurveAbi as Abi, 'sell', [aliceTokens / 4n, 0n]);
const tydro = await c.readContract({ address: curve, abi: krakCurveAbi, functionName: 'tydroBalance' });
check(tydro > 0n, `curve parked ${Number(tydro) / 1e6} USDC in the real Tydro`);

// 3. Time passes on the fork: interest accrues in Tydro, anyone harvests.
await c.increaseTime({ seconds: 7 * 86400 });
await c.mine({ blocks: 1 });
const harvested = await send(bob, curve, krakCurveAbi as Abi, 'harvestYield');
const [hv] = parseEventLogs({ abi: krakCurveAbi, eventName: 'YieldHarvested', logs: harvested.logs });
check(!!hv && hv.args.total > 0n, `7-day Tydro yield harvested: ${hv ? Number(hv.args.total) / 1e6 : 0} USDC`);

// 4. Bob buys the rest of the curve: graduation + migration to Uniswap v4 in the same transaction.
// The migration runs inside a try/catch, so a gas estimate alone would leave it out; the graduating buy
// gets room for it (the web does the same: GRADUATING_BUY_GAS).
await send(bob, d.quote, erc20Abi, 'approve', [curve, maxUint256]);
await send(bob, curve, krakCurveAbi as Abi, 'buy', [(target * 8n) / 5n, 0n], 2_000_000n);
const migrated = await c.readContract({ address: curve, abi: krakCurveAbi, functionName: 'migrated' });
check(migrated, 'graduated and migrated to Uniswap v4 in the graduating buy');

// 5. Alice stakes, then trades on v4 through the official Universal Router (web calldata builder).
const key = krakPoolKey(token, d.quote, d.hook);
const quoteIs0 = key.currency0.toLowerCase() === d.quote.toLowerCase();
await send(alice, token, erc20Abi, 'approve', [d.stake, maxUint256]);
const stakeAmt = (await bal(token, alice)) / 2n;
await send(alice, d.stake, krakFlexStakeAbi as Abi, 'stake', [token, stakeAmt]);

async function v4Swap(who: Address, buy: boolean, amountIn: bigint) {
  const inToken = buy ? d.quote : token;
  const zeroForOne = buy === quoteIs0;
  const { result } = await c.simulateContract({
    account: who,
    address: QUOTER,
    abi: v4QuoterAbi,
    functionName: 'quoteExactInputSingle',
    args: [{ poolKey: key, zeroForOne, exactAmount: amountIn, hookData: '0x' }],
  });
  const minOut = (result[0] * 99n) / 100n;
  await send(who, inToken, erc20Abi, 'approve', [PERMIT2, maxUint256]);
  const now = BigInt((await c.getBlock()).timestamp);
  await send(who, PERMIT2, permit2Abi as Abi, 'approve', [inToken, UR, maxUint160, Number(now + 86400n)]);
  const swap = encodeExactInSingle({ key, zeroForOne, amountIn, minAmountOut: minOut, deadline: now + 600n });
  const outToken = buy ? token : d.quote;
  const before = await bal(outToken, who);
  await send(who, UR, universalRouterAbi as Abi, 'execute', [swap.commands, swap.inputs, swap.deadline]);
  return { got: (await bal(outToken, who)) - before, quoted: result[0] };
}

const hookBefore = await c.readContract({ address: d.hook, abi: krakV4HookAbi, functionName: 'creatorFees', args: [token] });
const buyRes = await v4Swap(bob, true, 1_000n * U);
check(buyRes.got > 0n && buyRes.got === buyRes.quoted, `v4 buy via Universal Router: ${Number(buyRes.got) / 1e18} tokens (= quoter)`);
const hookAfter = await c.readContract({ address: d.hook, abi: krakV4HookAbi, functionName: 'creatorFees', args: [token] });
check(hookAfter - hookBefore === 15n * U, 'v4 buy paid exactly 1.5% (15 USDC) to the creator');
const sellRes = await v4Swap(bob, false, buyRes.got);
check(sellRes.got > 0n, `v4 sell via Universal Router: ${Number(sellRes.got) / 1e6} USDC`);

// 6. Claims.
const pending = await c.readContract({ address: d.stake, abi: krakFlexStakeAbi, functionName: 'pending', args: [token, alice] });
check(pending > 0n, `staker reward accrued: ${Number(pending) / 1e6} USDC`);
const aliceUsdc = await bal(d.quote, alice);
await send(alice, d.stake, krakFlexStakeAbi as Abi, 'claim', [token]);
check((await bal(d.quote, alice)) > aliceUsdc, 'staker claimed USDC');
await send(alice, d.stake, krakFlexStakeAbi as Abi, 'unstake', [token, stakeAmt]);
check((await bal(token, alice)) >= stakeAmt, 'unstaked 100%, no penalty');

const creatorUsdc = await bal(d.quote, creator);
await send(creator, curve, krakCurveAbi as Abi, 'claimCreatorFees');
await send(creator, d.hook, krakV4HookAbi as Abi, 'claimCreatorFees', [token]);
check((await bal(d.quote, creator)) > creatorUsdc, `creator claimed ${Number((await bal(d.quote, creator)) - creatorUsdc) / 1e6} USDC (curve + v4)`);
const treasuryUsdc = await bal(d.quote, d.treasury);
await send(bob, curve, krakCurveAbi as Abi, 'claimProtocolFees');
await send(bob, d.hook, krakV4HookAbi as Abi, 'claimProtocolFees');
check((await bal(d.quote, d.treasury)) > treasuryUsdc, 'protocol fees reached the treasury');

// 7. Direct launch: straight into a locked Uniswap v4 pool, first buy inside the launch, staking right away.
//    Every Direct stack: the first one, and the second ($3K / $5K / $10K, own hook and staking) when deployed.
const directTokens: Address[] = [];
const stacks = [
  ...(d.directLauncher ? [{ name: 'direct v1', launcher: d.directLauncher, hook: d.hook, stake: d.stake }] : []),
  ...(d.direct2 ? [{ name: 'direct v2', launcher: d.direct2.directLauncher, hook: d.direct2.hook, stake: d.direct2.stake }] : []),
];
if (stacks.length === 0) check(false, 'deployment has no directLauncher (redeploy with the current script)');
for (const st of stacks) {
  const mcap = await c.readContract({ address: st.launcher, abi: krakDirectLauncherAbi, functionName: 'startMarketCap', args: [1] });
  await send(creator, d.quote, erc20Abi, 'approve', [st.launcher, 100n * U]);
  const r = await send(creator, st.launcher, krakDirectLauncherAbi as Abi, 'launchDirect', [
    { name: `E2E ${st.name}`, symbol: 'E2ED', metadataURI: '', initialBuyAmount: 100n * U },
    1,
  ]);
  const [dev] = parseEventLogs({ abi: krakDirectLauncherAbi, eventName: 'DirectLaunched', logs: r.logs });
  const directToken = dev!.args.token;
  directTokens.push(directToken);
  const firstBuy = await bal(directToken, creator);
  check(
    firstBuy > 0n && firstBuy <= 50_000_000n * 10n ** 18n,
    `${st.name}: launch at $${Number(mcap / U).toLocaleString('en-US')} with the creator's first buy: ${Number(firstBuy) / 1e18} tokens`,
  );
  const registered = await c.readContract({ address: st.hook, abi: krakV4HookAbi, functionName: 'poolOf', args: [directToken] });
  check(!/^0x0+$/.test(registered), `${st.name}: pool registered in its own hook`);

  const dKey = krakPoolKey(directToken, d.quote, st.hook);
  const dQuoteIs0 = dKey.currency0.toLowerCase() === d.quote.toLowerCase();
  const before = await c.readContract({ address: st.hook, abi: krakV4HookAbi, functionName: 'creatorFees', args: [directToken] });
  const now = BigInt((await c.getBlock()).timestamp);
  await send(bob, PERMIT2, permit2Abi as Abi, 'approve', [d.quote, UR, maxUint160, Number(now + 86400n)]);
  const swap = encodeExactInSingle({ key: dKey, zeroForOne: dQuoteIs0, amountIn: 1_000n * U, minAmountOut: 0n, deadline: now + 600n });
  await send(bob, UR, universalRouterAbi as Abi, 'execute', [swap.commands, swap.inputs, swap.deadline]);
  const after = await c.readContract({ address: st.hook, abi: krakV4HookAbi, functionName: 'creatorFees', args: [directToken] });
  check(after - before === 15n * U, `${st.name}: buy via Universal Router paid exactly 1.5% (15 USDC) to the creator`);

  const bobTokens = await bal(directToken, bob);
  await send(bob, directToken, erc20Abi, 'approve', [st.stake, maxUint256]);
  await send(bob, st.stake, krakFlexStakeAbi as Abi, 'stake', [directToken, bobTokens]);
  check((await c.readContract({ address: st.stake, abi: krakFlexStakeAbi, functionName: 'pools', args: [directToken] }))[0] === bobTokens, `${st.name}: staked right away`);

  const creatorBefore = await bal(d.quote, creator);
  await send(creator, st.hook, krakV4HookAbi as Abi, 'claimCreatorFees', [directToken]);
  check((await bal(d.quote, creator)) - creatorBefore >= 15n * U, `${st.name}: creator claimed from its own hook`);
  const treasuryBefore = await bal(d.quote, d.treasury);
  await send(bob, st.hook, krakV4HookAbi as Abi, 'claimProtocolFees');
  check((await bal(d.quote, d.treasury)) > treasuryBefore, `${st.name}: INKING's share reached the one treasury`);
}

// 8. Indexer.
await new Promise((r) => setTimeout(r, 4000));
try {
  const t = await (await fetch(`${API}/tokens/${token}`)).json();
  check(t.token?.status === 'MIGRATED', `indexer: token status ${t.token?.status}`);
  const venues = new Set(t.trades?.map((x: { venue: string }) => x.venue));
  check(venues.has('CURVE') && venues.has('V4'), `indexer: ${t.trades?.length} trades on curve and v4`);
  check(BigInt(t.token?.yieldHarvested ?? 0) > 0n, 'indexer: yield recorded');
  for (const directToken of directTokens) {
    const dt = await (await fetch(`${API}/tokens/${directToken}`)).json();
    check(dt.token?.mode === 'DIRECT' && dt.trades?.length >= 2, `indexer: direct coin ${dt.token?.name} mode ${dt.token?.mode}, ${dt.trades?.length} trades`);
  }
  const s = await (await fetch(`${API}/stats`)).json();
  check(BigInt(s.creatorEarned) > 0n, `indexer: platform creator earnings ${Number(BigInt(s.creatorEarned)) / 1e6} USDC`);
} catch (e) {
  check(false, `indexer not reachable at ${API} (${(e as Error).message})`);
}

console.log(failures === 0 ? '\nE2E LULUS' : `\nE2E: ${failures} gagal`);
console.log(`(deployer ${deployer} tidak dipakai di alur pengguna)`);
process.exit(failures === 0 ? 0 : 1);
