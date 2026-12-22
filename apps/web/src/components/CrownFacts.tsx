'use client';

import type { Abi } from 'viem';
import { useReadContract } from 'wagmi';
import { krakFactoryAbi } from '@krakink/shared';
import { price, mcap, usd } from '@/lib/format';
import { CURVE_SUPPLY, deployment, GRADUATION_QUOTE, LIVE, VIRTUAL_TOKEN_RESERVE } from '@/lib/net';

/**
 * The crown target for new Curve launches, read from the factory (the owner can change it for future launches),
 * and the curve figures that follow from it. Sample data uses the default target.
 */
export function useCrownTarget(): bigint | undefined {
  const { data } = useReadContract({
    address: deployment.factory,
    abi: krakFactoryAbi as Abi,
    functionName: 'graduationThreshold',
    query: { enabled: LIVE, staleTime: 60_000 },
  });
  if (!LIVE) return GRADUATION_QUOTE;
  return typeof data === 'bigint' ? data : undefined;
}

/** Curve figures for a target: the same maths as KrakCurve (virtual reserve rounded up, constant product). */
export function curveFigures(target: bigint) {
  const left = VIRTUAL_TOKEN_RESERVE - CURVE_SUPPLY;
  const virtualQuote = (target * left + CURVE_SUPPLY - 1n) / CURVE_SUPPLY;
  const startPriceE18 = (virtualQuote * 10n ** 30n) / VIRTUAL_TOKEN_RESERVE;
  const endPriceE18 = ((virtualQuote + target) * 10n ** 30n) / left;
  return { virtualQuote, startPriceE18, endPriceE18 };
}

type What = 'target' | 'startMcap' | 'endMcap' | 'virtualQuote' | 'firstPrice' | 'lastPrice';

/** One crown figure as text, e.g. <CrownFact what="target" /> -> "$10,000". "…" until the chain answers. */
export function CrownFact({ what }: { what: What }) {
  const target = useCrownTarget();
  if (target === undefined) return <span className="num">…</span>;
  const f = curveFigures(target);
  const text = {
    target: usd(target, 0),
    startMcap: mcap(f.startPriceE18),
    endMcap: mcap(f.endPriceE18),
    virtualQuote: usd(f.virtualQuote, 0).replace(/^\$/, ''),
    firstPrice: price(f.startPriceE18),
    lastPrice: price(f.endPriceE18),
  }[what];
  return <span className="num">{text}</span>;
}
