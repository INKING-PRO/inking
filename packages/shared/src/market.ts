import { parseAbi, zeroAddress, type Address } from 'viem';
import { inkMainnetAddresses } from './addresses';
import type { PoolKey } from './v4';

/**
 * Market data and routes that already exist on Ink mainnet, outside INKING's own contracts.
 * Checked on-chain 2026-12-21 with scripts/check-eth-route.ts.
 */

/** WETH9, the OP Stack predeploy (symbol() returns "WETH"). Tydro's oracle prices ETH through it. */
export const WETH_INK = '0x4200000000000000000000000000000000000006' as Address;

/**
 * Native ETH / USDC on Uniswap v4, fee 0.30%, tick spacing 60, no hook: the deepest ETH/USDC v4 pool on Ink
 * (StateView liquidity 1.7e15 against 1.1e9 for the 0.01% pool and 2.8e6 for the 0.05% pool; 1% pool empty).
 * Used by "pay with ETH": ETH goes in, USDC comes out, then the normal USDC buy runs.
 */
export const ETH_USDC_POOL: PoolKey = {
  currency0: zeroAddress,
  currency1: inkMainnetAddresses.tokens.USDC.address,
  fee: 3000,
  tickSpacing: 60,
  hooks: zeroAddress,
};

/** Tydro is Aave v3: several outputs, so viem returns an array; index 2 is currentLiquidityRate (ray, yearly). */
export const tydroReserveAbi = parseAbi([
  'function getReserveData(address) view returns ((uint256 data) configuration, uint128 liquidityIndex, uint128 currentLiquidityRate, uint128 variableBorrowIndex, uint128 currentVariableBorrowRate, uint128 currentStableBorrowRate, uint40 lastUpdateTimestamp, uint16 id, address aTokenAddress, address stableDebtTokenAddress, address variableDebtTokenAddress, address interestRateStrategyAddress, uint128 accruedToTreasury, uint128 unbacked, uint128 isolationModeTotalDebt)',
]);

/** Aave oracle: USD price with 8 decimals. */
export const aaveOracleAbi = parseAbi(['function getAssetPrice(address) view returns (uint256)']);

/** Yearly rate in ray (1e27) -> yearly yield with continuous compounding, as a fraction (0.0166 = 1.66%). */
export const rayToApy = (ray: bigint) => Math.exp(Number(ray) / 1e27) - 1;
