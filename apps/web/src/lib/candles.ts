import type { TradeRow } from './api';
import { priceNumber } from './format';

export type Candle = { time: number; open: number; high: number; low: number; close: number; volume: number };

export const INTERVALS = [
  { key: '1m', seconds: 60 },
  { key: '5m', seconds: 300 },
  { key: '15m', seconds: 900 },
  { key: '1h', seconds: 3600 },
  { key: '4h', seconds: 14_400 },
] as const;
export type IntervalKey = (typeof INTERVALS)[number]['key'];

/** Trades (oldest first) -> candles. Each candle opens where the previous one closed, so there are no gaps. */
export function toCandles(trades: TradeRow[], seconds: number): Candle[] {
  const out: Candle[] = [];
  for (const t of trades) {
    const p = priceNumber(t.priceE18);
    const time = Math.floor(Number(t.timestamp) / seconds) * seconds;
    const volume = Number(t.quoteAmount) / 1e6;
    const last = out.at(-1);
    if (last && last.time === time) {
      last.high = Math.max(last.high, p);
      last.low = Math.min(last.low, p);
      last.close = p;
      last.volume += volume;
    } else {
      const open = last ? last.close : p;
      out.push({ time, open, high: Math.max(open, p), low: Math.min(open, p), close: p, volume });
    }
  }
  return out;
}

/** The smallest interval that keeps the whole history within about 90 candles. */
export function pickInterval(trades: TradeRow[]): IntervalKey {
  if (trades.length < 2) return '1m';
  const span = Number(trades.at(-1)!.timestamp) - Number(trades[0]!.timestamp);
  return (INTERVALS.find((i) => span / i.seconds <= 90) ?? INTERVALS.at(-1)!).key;
}
