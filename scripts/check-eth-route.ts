// Read-only check on Ink mainnet: which Uniswap v4 pool should "pay with ETH" use to turn ETH into USDC,
// what does 1 ETH buy there, and what do Tydro's oracle and USDC reserve say. Nothing is sent.
//   npx tsx scripts/check-eth-route.ts
import { createPublicClient, encodeAbiParameters, http, keccak256, parseAbi, parseEther, zeroAddress, type Address } from 'viem';
import { ink } from 'viem/chains';
import { inkMainnetAddresses as a, v4QuoterAbi } from '@krakink/shared';

const c = createPublicClient({ chain: ink, transport: http(process.env.KRAK_RPC || 'https://rpc-gel.inkonchain.com') });
const USDC = a.tokens.USDC.address;
const WETH = '0x4200000000000000000000000000000000000006' as Address; // OP Stack predeploy

const stateView = parseAbi([
  'function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)',
  'function getLiquidity(bytes32 poolId) view returns (uint128)',
]);

const TIERS = [
  [100, 1],
  [500, 10],
  [3000, 60],
  [10000, 200],
] as const;

console.log('WETH symbol:', await c.readContract({ address: WETH, abi: parseAbi(['function symbol() view returns (string)']), functionName: 'symbol' }));
for (const [fee, tickSpacing] of TIERS) {
  const key = { currency0: zeroAddress, currency1: USDC, fee, tickSpacing, hooks: zeroAddress } as const;
  const id = keccak256(
    encodeAbiParameters(
      [{ type: 'address' }, { type: 'address' }, { type: 'uint24' }, { type: 'int24' }, { type: 'address' }],
      [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
    ),
  );
  const [slot0, liq] = await Promise.all([
    c.readContract({ address: a.uniswapV4.stateView.address, abi: stateView, functionName: 'getSlot0', args: [id] }),
    c.readContract({ address: a.uniswapV4.stateView.address, abi: stateView, functionName: 'getLiquidity', args: [id] }),
  ]);
  let out = 'no quote';
  if (liq > 0n) {
    try {
      const { result } = await c.simulateContract({
        address: a.uniswapV4.v4Quoter.address,
        abi: v4QuoterAbi,
        functionName: 'quoteExactInputSingle',
        args: [{ poolKey: key, zeroForOne: true, exactAmount: parseEther('1'), hookData: '0x' }],
      });
      out = `1 ETH -> ${Number(result[0]) / 1e6} USDC`;
    } catch (e) {
      out = `quote failed: ${String(e).slice(0, 80)}`;
    }
  }
  console.log(`fee ${fee} / ts ${tickSpacing}  id ${id}  sqrtP ${slot0[0]}  liquidity ${liq}  ${out}`);
}

const oracle = parseAbi(['function getAssetPrice(address) view returns (uint256)']);
const ethUsd = await c.readContract({ address: a.tydro.oracle.address, abi: oracle, functionName: 'getAssetPrice', args: [WETH] });
console.log('Tydro oracle ETH/USD:', Number(ethUsd) / 1e8);

const reserve = parseAbi([
  'function getReserveData(address) view returns ((uint256 data) configuration, uint128 liquidityIndex, uint128 currentLiquidityRate, uint128 variableBorrowIndex, uint128 currentVariableBorrowRate, uint128 currentStableBorrowRate, uint40 lastUpdateTimestamp, uint16 id, address aTokenAddress, address stableDebtTokenAddress, address variableDebtTokenAddress, address interestRateStrategyAddress, uint128 accruedToTreasury, uint128 unbacked, uint128 isolationModeTotalDebt)',
]);
const r = await c.readContract({ address: a.tydro.pool.address, abi: reserve, functionName: 'getReserveData', args: [USDC] });
// Several outputs come back as an array: [configuration, liquidityIndex, currentLiquidityRate, ...].
const apr = Number(r[2]) / 1e27;
console.log(`Tydro USDC supply APR ${(apr * 100).toFixed(3)}%  APY ${((Math.exp(apr) - 1) * 100).toFixed(3)}%  aToken ${r[8]}`);
