'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import type { TradeRow } from '@/lib/api';
import { INTERVALS, pickInterval, toCandles, type IntervalKey } from '@/lib/candles';
import { tinyUsd } from '@/lib/format';

type Handles = {
  chart: IChartApi;
  candles: ISeriesApi<'Candlestick'>;
  volume: ISeriesApi<'Histogram'>;
  up: string;
  down: string;
};

/** "#rrggbb" -> "rgba(r, g, b, a)"; the chart canvas needs plain colours. */
function alpha(hex: string, a: number): string {
  const n = parseInt(hex.replace('#', ''), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** Candles built from the coin's trades. Colours come from the page's CSS tokens. */
export function PriceChart({ trades }: { trades: TradeRow[] }) {
  const el = useRef<HTMLDivElement>(null);
  const handles = useRef<Handles | null>(null);
  const fitted = useRef<string>('');
  const [ready, setReady] = useState(false);
  const [picked, setPicked] = useState<IntervalKey | null>(null);

  const key = picked ?? pickInterval(trades);
  const data = useMemo(() => toCandles(trades, INTERVALS.find((i) => i.key === key)!.seconds), [trades, key]);

  useEffect(() => {
    const node = el.current;
    if (!node) return;
    let dead = false;
    let chart: IChartApi | undefined;
    import('lightweight-charts').then(({ createChart, CandlestickSeries, HistogramSeries, ColorType, CrosshairMode }) => {
      if (dead) return;
      const css = getComputedStyle(node);
      const v = (name: string) => css.getPropertyValue(name).trim();
      const up = v('--up');
      const down = v('--down');
      chart = createChart(node, {
        autoSize: true,
        layout: {
          background: { type: ColorType.Solid, color: v('--surface') },
          textColor: v('--text-3'),
          fontFamily: `${v('--font-mono')}, ui-monospace, monospace`,
          fontSize: 11,
        },
        grid: { vertLines: { color: v('--line-2') }, horzLines: { color: v('--line-2') } },
        rightPriceScale: { borderColor: v('--line') },
        timeScale: { borderColor: v('--line'), timeVisible: true, secondsVisible: false },
        crosshair: { mode: CrosshairMode.Normal },
      });
      const candles = chart.addSeries(CandlestickSeries, {
        upColor: up,
        downColor: down,
        borderUpColor: up,
        borderDownColor: down,
        wickUpColor: up,
        wickDownColor: down,
        priceFormat: { type: 'custom', minMove: 1e-9, formatter: (p: number) => (p < 1e-9 ? '' : tinyUsd(p)) },
      });
      candles.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.24 } });
      const volume = chart.addSeries(HistogramSeries, { priceScaleId: '', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
      volume.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
      handles.current = { chart, candles, volume, up, down };
      setReady(true);
    });
    return () => {
      dead = true;
      handles.current = null;
      chart?.remove();
    };
  }, []);

  useEffect(() => {
    const h = handles.current;
    if (!ready || !h) return;
    h.candles.setData(data.map((c) => ({ time: c.time as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close })));
    h.volume.setData(data.map((c) => ({ time: c.time as UTCTimestamp, value: c.volume, color: alpha(c.close >= c.open ? h.up : h.down, 0.35) })));
    // Fit once per interval; later refreshes keep whatever the reader has scrolled or zoomed to.
    if (data.length && fitted.current !== key) {
      fitted.current = key;
      h.chart.timeScale().fitContent();
    }
  }, [ready, data, key]);

  return (
    <section className="panel t-chart">
      <div className="panel-head">
        <h2>Price</h2>
        <div className="seg" role="group" aria-label="Candle size">
          {INTERVALS.map((i) => (
            <button key={i.key} type="button" aria-pressed={key === i.key} onClick={() => setPicked(i.key)}>
              {i.key}
            </button>
          ))}
        </div>
      </div>
      <div className="chart">
        <div className="chart-el" ref={el} />
        {trades.length === 0 && <p className="chart-empty">No trades yet. The first buy draws the first candle.</p>}
      </div>
    </section>
  );
}
