'use client';

import { useLive } from '@/lib/live';
import { BrandLogo } from './Logos';

/** Live figures straight from Ink mainnet: latest block, ETH price (Tydro oracle) and Tydro's USDC rate. */
export function ChainStatus() {
  const { market } = useLive();
  return (
    <span className="chain-status" aria-live="off">
      <span className="cs-item">
        <i className="cs-dot" aria-hidden="true" />
        <BrandLogo name="ink" size={14} decorative />
        Ink {market.block ? <span className="num">#{market.block.toLocaleString('en-US')}</span> : <span className="muted">connecting…</span>}
      </span>
      {market.ethUsd !== undefined && (
        <span className="cs-item">
          <BrandLogo name="eth" size={14} decorative />
          ETH <span className="num">${market.ethUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })}</span>
        </span>
      )}
      {market.apy !== undefined && (
        <span className="cs-item">
          <BrandLogo name="tydro" size={14} decorative />
          Tydro USDC <span className="num">{(market.apy * 100).toFixed(2)}%</span>
        </span>
      )}
    </span>
  );
}
