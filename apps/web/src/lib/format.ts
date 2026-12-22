import { formatUnits } from 'viem';

/** USDC (6 decimals) -> "$1,234.56" */
export function usd(v: bigint | string | undefined, digits = 2): string {
  if (v === undefined) return '—';
  const n = Number(formatUnits(BigInt(v), 6));
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** USDC (6 decimals) as a wallet balance -> "1,234.56 USDC". Use `usd` for prices and totals. */
export function usdc(v: bigint | string | undefined): string {
  if (v === undefined) return '—';
  const n = Number(formatUnits(BigInt(v), 6));
  return `${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`;
}

/** ETH (18 decimals), short -> "0.0123 ETH", "1.234 ETH", "<0.0001 ETH". */
export function ethAmount(v: bigint | string | undefined): string {
  if (v === undefined) return '—';
  const n = Number(formatUnits(BigInt(v), 18));
  if (n === 0) return '0 ETH';
  if (n < 0.0001) return '<0.0001 ETH';
  return `${n.toLocaleString('en-US', { maximumFractionDigits: n < 1 ? 4 : 3 })} ETH`;
}

/** Token amount (18 decimals) -> "12.3M" style */
export function tokens(v: bigint | string | undefined): string {
  if (v === undefined) return '—';
  const n = Number(formatUnits(BigInt(v), 18));
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(2)}K`;
  return n.toLocaleString('en-US', { maximumFractionDigits: 4 });
}

/** USDC (6 decimals) -> "$48.2K" style, for dense rows. */
export function usdShort(v: bigint | string | undefined): string {
  if (v === undefined) return '—';
  const n = Number(formatUnits(BigInt(v), 6));
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e4) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toLocaleString('en-US', { maximumFractionDigits: n < 100 ? 2 : 0 })}`;
}

/** priceE18 (USD per whole token, 18 decimals) as a plain number. */
export const priceNumber = (priceE18: bigint | string) => Number(BigInt(priceE18)) / 1e18;

/** A tiny USD price with 4 significant digits and no exponent: 0.00001594 */
export function tinyUsd(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  const digits = Math.min(18, Math.max(2, 3 - Math.floor(Math.log10(n))));
  return n.toFixed(digits);
}

/** priceE18 -> "$0.00001594" */
export function price(priceE18: bigint | string | undefined): string {
  if (priceE18 === undefined) return '—';
  return `$${tinyUsd(priceNumber(priceE18))}`;
}

/** Market cap of the 1B supply, in USDC units (6 decimals). */
export const mcapUnits = (priceE18: bigint | string) => (BigInt(priceE18) * 1_000_000_000n) / 10n ** 12n;

/** Market cap of 1B supply from priceE18. */
export function mcap(priceE18: bigint | string | undefined): string {
  if (priceE18 === undefined) return '—';
  return usdShort(mcapUnits(priceE18));
}

export function short(a: string | undefined): string {
  return a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '—';
}

let clockOffset = 0;
/** Chain time minus this computer's time, in seconds. The local fork can run ahead after tests move time forward. */
export function setClockOffset(seconds: number) {
  clockOffset = seconds;
}
/** "Now" on the chain the app reads. */
export const nowSec = () => Math.floor(Date.now() / 1000) + clockOffset;

export function ago(ts: bigint | string | number): string {
  const s = Math.max(0, nowSec() - Number(ts));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}
