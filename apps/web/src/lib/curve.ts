import { CURVE_SUPPLY, VIRTUAL_QUOTE_RESERVE, VIRTUAL_TOKEN_RESERVE } from './net';

/**
 * Same integer math as KrakCurve, used for instant previews. The contract's own quote is still the source of truth.
 * `vq` is the curve's virtual USDC reserve: `virtualQuoteOf(token)` for a coin, `virtualQuoteFor(threshold)` for a new
 * launch. It defaults to the $50,000 curve.
 */
const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/** Virtual USDC reserve for a crown target, exactly as KrakCurve.initialize sets it (rounded up). */
export const virtualQuoteFor = (threshold: bigint) => ceilDiv(threshold * (VIRTUAL_TOKEN_RESERVE - CURVE_SUPPLY), CURVE_SUPPLY);

/** 3% tax, rounded up, in quote units. */
export const taxOf = (amount: bigint) => ceilDiv(amount * 300n, 10_000n);

/** Tax split 1.5 / 1.0 / 0.5: creator, protocol, utility (takes the remainder). */
export function splitTax(tax: bigint) {
  const creator = (tax * 150n) / 300n;
  const protocol = (tax * 100n) / 300n;
  return { creator, protocol, utility: tax - creator - protocol };
}

export function reserves(tokensSold: bigint, vq = VIRTUAL_QUOTE_RESERVE) {
  const t = VIRTUAL_TOKEN_RESERVE - tokensSold;
  return { q: ceilDiv(vq * VIRTUAL_TOKEN_RESERVE, t), t };
}

/** USD price of one whole token at `tokensSold`, 18 decimals (same scale as the indexer's priceE18). */
export function priceAt(tokensSold: bigint, vq = VIRTUAL_QUOTE_RESERVE): bigint {
  const { q, t } = reserves(tokensSold, vq);
  return (q * 10n ** 30n) / t;
}

/** Net USDC raised when `tokensSold` tokens are out. */
export function principalAt(tokensSold: bigint, vq = VIRTUAL_QUOTE_RESERVE): bigint {
  return reserves(tokensSold, vq).q - vq;
}

/** Buy with `gross` USDC (tax included) -> tokens out and tax. */
export function previewBuy(tokensSold: bigint, gross: bigint, vq = VIRTUAL_QUOTE_RESERVE): readonly [bigint, bigint] {
  const { q, t } = reserves(tokensSold, vq);
  const tax = taxOf(gross);
  let out = t - ceilDiv(vq * VIRTUAL_TOKEN_RESERVE, q + gross - tax);
  const remaining = CURVE_SUPPLY - tokensSold;
  if (out > remaining) out = remaining;
  return [out, tax];
}

/** Sell `amount` tokens -> USDC out after tax, and the tax. */
export function previewSell(tokensSold: bigint, amount: bigint, vq = VIRTUAL_QUOTE_RESERVE): readonly [bigint, bigint] {
  if (amount > tokensSold) amount = tokensSold;
  const { q, t } = reserves(tokensSold, vq);
  const gross = q - ceilDiv(vq * VIRTUAL_TOKEN_RESERVE, t + amount);
  const tax = taxOf(gross);
  return [gross - tax, tax];
}
