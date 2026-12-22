import { parseUnits } from 'viem';
import type { TokenRow } from './api';
import { CURVE_SUPPLY, GRADUATION_QUOTE, VIRTUAL_QUOTE_RESERVE, VIRTUAL_TOKEN_RESERVE } from './net';

/** Keeps only digits and one dot, so a typed amount is always a plain decimal. */
export function cleanAmount(v: string): string {
  const s = v.replace(/,/g, '.').replace(/[^0-9.]/g, '');
  const dot = s.indexOf('.');
  return dot < 0 ? s : s.slice(0, dot + 1) + s.slice(dot + 1).replace(/\./g, '');
}

/** Typed amount -> base units. Anything that is not a number counts as zero. */
export function parseAmount(v: string, decimals: number): bigint {
  try {
    return v && v !== '.' ? parseUnits(v, decimals) : 0n;
  } catch {
    return 0n;
  }
}

/**
 * USDC a curve coin must raise to be crowned (USDC units), worked back from its row's `virtualQuote`.
 * KrakCurve.initialize sets virtualQuoteReserve = ceil(threshold * (1,074M - 800M) / 800M), so
 * threshold = floor(virtualQuote * 800M / 274M). That is exact for any target in whole cents ($50,000 -> 17,125 -> $50,000).
 * Direct coins have no crown target: 0. Rows without `virtualQuote` (sample set) use the default $50,000.
 */
export function thresholdOf(t: Pick<TokenRow, 'virtualQuote' | 'mode'>): bigint {
  if (t.mode === 'DIRECT') return 0n;
  if (!t.virtualQuote) return GRADUATION_QUOTE;
  return (BigInt(t.virtualQuote) * CURVE_SUPPLY) / (VIRTUAL_TOKEN_RESERVE - CURVE_SUPPLY);
}

/** The curve's virtual USDC reserve, for the local curve math in curve.ts. Falls back to the default curve. */
export const virtualQuoteOf = (t: Pick<TokenRow, 'virtualQuote' | 'mode'>): bigint =>
  t.mode !== 'DIRECT' && t.virtualQuote ? BigInt(t.virtualQuote) : VIRTUAL_QUOTE_RESERVE;

/** How far a coin is toward the crown: USDC raised over its target, 0 to 1. */
export function raised(t: Pick<TokenRow, 'principal' | 'status' | 'virtualQuote' | 'mode'>): number {
  if (t.status !== 'BONDING') return 1;
  const goal = thresholdOf(t);
  return goal > 0n ? Math.min(1, Number(BigInt(t.principal)) / Number(goal)) : 1;
}

/** 1% slippage floor. */
export const minOut = (out: bigint) => out - out / 100n;
