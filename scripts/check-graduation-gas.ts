// Regression check on the local fork for the gas guard (docs/SELF-AUDIT.md section 1):
// a wallet that sends the graduating buy with nothing but its own gas estimate must still get the move to
// Uniswap v4 in the same transaction. Before the fix the estimate left the migration out.
//   needs: fork + `npm run fork:deploy`, then `npx tsx scripts/check-graduation-gas.ts`
import { createTestClient, erc20Abi, http, maxUint256, parseEventLogs, publicActions, walletActions, type Abi } from 'viem';
import { getDeployment, krakCurveAbi, krakFactoryAbi } from '@krakink/shared';
import { ANVIL_ACCOUNTS, FORK_RPC, forkChain } from '@krakink/shared/fork';

const d = getDeployment('fork');
const c = createTestClient({ chain: forkChain, mode: 'anvil', transport: http(FORK_RPC) })
  .extend(publicActions)
  .extend(walletActions);
const who = ANVIL_ACCOUNTS[3];

/** Exactly what a plain wallet does: estimate, then send with that limit and no headroom. */
async function plainSend(address: `0x${string}`, abi: Abi, functionName: string, args: readonly unknown[]) {
  const gas = await c.estimateContractGas({ account: who, address, abi, functionName, args });
  const hash = await c.writeContract({ account: who, address, abi, functionName, args, gas, chain: forkChain });
  const r = await c.waitForTransactionReceipt({ hash });
  return { r, gas };
}

const launch = await plainSend(d.factory, krakFactoryAbi as Abi, 'launchToken', [{ name: 'Gas Check', symbol: 'GASCHK', metadataURI: '', initialBuyAmount: 0n }]);
const [ev] = parseEventLogs({ abi: krakFactoryAbi, eventName: 'TokenLaunched', logs: launch.r.logs });
const curve = ev!.args.curve;
await plainSend(d.quote, erc20Abi as Abi, 'approve', [curve, maxUint256]);
const buy = await plainSend(curve, krakCurveAbi as Abi, 'buy', [80_000n * 10n ** 6n, 0n]);
const graduated = await c.readContract({ address: curve, abi: krakCurveAbi, functionName: 'graduated' });
const migrated = await c.readContract({ address: curve, abi: krakCurveAbi, functionName: 'migrated' });
console.log(`graduating buy: status ${buy.r.status}, gas estimate ${buy.gas}, used ${buy.r.gasUsed}`);
console.log(`graduated ${graduated}, moved to Uniswap v4 in the same buy: ${migrated}`);
if (!graduated || !migrated) {
  console.log('GAGAL');
  process.exit(1);
}
console.log('LULUS');
