/**
 * Uniswap v4 price maths, ported from v4-core TickMath and KrakDirectLauncher._range so the indexer gets the
 * exact numbers the contracts use (bigint only, no floating point in the result).
 */

const Q192 = 2n ** 192n;
const MAX_UINT256 = 2n ** 256n - 1n;
/** priceE18 = USD price of one whole token with 18 decimals = quote units per token wei x 1e30 (USDC has 6). */
const PRICE_SCALE = 10n ** 30n;
const SUPPLY = 1_000_000_000n * 10n ** 18n;
const TICK_SPACING = 200;

/** TickMath.getSqrtPriceAtTick: sqrt(1.0001^tick) as Q64.96, rounded up like the library. */
export function sqrtPriceAtTick(tick: number): bigint {
  const abs = BigInt(Math.abs(tick));
  let price = abs & 0x1n ? 0xfffcb933bd6fad37aa2d162d1a594001n : 1n << 128n;
  const steps: [bigint, bigint][] = [
    [0x2n, 0xfff97272373d413259a46990580e213an],
    [0x4n, 0xfff2e50f5f656932ef12357cf3c7fdccn],
    [0x8n, 0xffe5caca7e10e4e61c3624eaa0941cd0n],
    [0x10n, 0xffcb9843d60f6159c9db58835c926644n],
    [0x20n, 0xff973b41fa98c081472e6896dfb254c0n],
    [0x40n, 0xff2ea16466c96a3843ec78b326b52861n],
    [0x80n, 0xfe5dee046a99a2a811c461f1969c3053n],
    [0x100n, 0xfcbe86c7900a88aedcffc83b479aa3a4n],
    [0x200n, 0xf987a7253ac413176f2b074cf7815e54n],
    [0x400n, 0xf3392b0822b70005940c7a398e4b70f3n],
    [0x800n, 0xe7159475a2c29b7443b29c7fa6e889d9n],
    [0x1000n, 0xd097f3bdfd2022b8845ad8f792aa5825n],
    [0x2000n, 0xa9f746462d870fdf8a65dc1f90e061e5n],
    [0x4000n, 0x70d869a156d2a1b890bb3df62baf32f7n],
    [0x8000n, 0x31be135f97d08fd981231505542fcfa6n],
    [0x10000n, 0x9aa508b5b7a84e1c677de54f3e99bc9n],
    [0x20000n, 0x5d6af8dedb81196699c329225ee604n],
    [0x40000n, 0x2216e584f5fa1ea926041bedfe98n],
    [0x80000n, 0x48a170391f7dc42444e8fa2n],
  ];
  for (const [bit, factor] of steps) if (abs & bit) price = (price * factor) >> 128n;
  if (tick > 0) price = MAX_UINT256 / price;
  return (price + (1n << 32n) - 1n) >> 32n;
}

/** TickMath.getTickAtSqrtPrice: the greatest tick whose sqrt price is <= `sqrtP` (estimate, then exact correction). */
function tickAtSqrtPrice(sqrtP: bigint): number {
  let tick = Math.floor((2 * (Math.log(Number(sqrtP)) - 96 * Math.LN2)) / Math.log(1.0001));
  while (sqrtPriceAtTick(tick) > sqrtP) tick--;
  while (sqrtPriceAtTick(tick + 1) <= sqrtP) tick++;
  return tick;
}

/** Floor square root (OpenZeppelin Math.sqrt). */
function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  // Newton from a start above the root converges down to the floor root.
  let x = BigInt(Math.ceil(Math.sqrt(Number(n)) * (1 + 1e-9))) + 1n;
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}

/** A v4 pool's sqrtPriceX96 -> priceE18 of the token. The raw pool price is currency1 per currency0. */
export function priceE18FromSqrt(sqrtP: bigint, tokenIs0: boolean): bigint {
  if (sqrtP === 0n) return 0n;
  const sq = sqrtP * sqrtP;
  return tokenIs0 ? (sq * PRICE_SCALE) / Q192 : (Q192 * PRICE_SCALE) / sq;
}

/**
 * Opening sqrt price of a Direct coin's pool, exactly as KrakDirectLauncher._range: the tier market cap for the
 * whole supply, as a tick, rounded down (toward -infinity) to the 200 tick spacing. Up to ~2% off the tier.
 */
export function directOpenSqrtPrice(mcap: bigint, tokenIs0: boolean): bigint {
  const ratioX192 = tokenIs0 ? (mcap * Q192) / SUPPLY : (SUPPLY * Q192) / mcap;
  const tick = tickAtSqrtPrice(isqrt(ratioX192));
  const edge = Math.floor(tick / TICK_SPACING) * TICK_SPACING;
  return sqrtPriceAtTick(edge);
}
