'use client';

import { useReadContract } from 'wagmi';
import { krakCurveAbi, krakV4HookAbi } from '@krakink/shared';
import type { TokenRow } from '@/lib/api';
import { usd } from '@/lib/format';
import { LIVE, stackFor } from '@/lib/net';
import { sampleClaimable } from '@/lib/sample';
import { BrandLogo } from '../Logos';

/** Where the coin's USDC sits and what it has earned. */
export function Reserve({ token }: { token: TokenRow }) {
  const on = { enabled: LIVE, refetchInterval: 6000 } as const;
  const curve = { address: token.curve, abi: krakCurveAbi } as const;
  const { data: assets } = useReadContract({ ...curve, functionName: 'totalAssets', query: on });
  const { data: inTydro } = useReadContract({ ...curve, functionName: 'tydroBalance', query: on });
  const { data: earning } = useReadContract({ ...curve, functionName: 'yieldActive', query: on });
  const { data: curveFees } = useReadContract({ ...curve, functionName: 'creatorFees', query: on });
  const { data: hookFees } = useReadContract({
    address: stackFor(token).hook,
    abi: krakV4HookAbi,
    functionName: 'creatorFees',
    args: [token.address],
    query: on,
  });

  const unclaimed = LIVE ? (curveFees === undefined || hookFees === undefined ? undefined : curveFees + hookFees) : sampleClaimable(token.address);
  // Only a coin still on its curve keeps USDC in Tydro. At the crown the reserve moves into the Uniswap pool,
  // and a Direct coin never had one.
  const onCurve = token.status === 'BONDING' && token.mode !== 'DIRECT';

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Reserve</h2>
        {onCurve && (
          <span className="muted">
            <BrandLogo name="tydro" size={16} decorative /> Earns in Tydro
          </span>
        )}
      </div>
      <dl className="kv">
        {onCurve && (
          <div>
            <dt>USDC behind the curve</dt>
            <dd className="num">{usd(LIVE ? assets : token.principal)}</dd>
          </div>
        )}
        {LIVE && onCurve && (
          <div>
            <dt>{earning === false ? 'In Tydro (paused)' : 'Earning in Tydro'}</dt>
            <dd className="num">{usd(inTydro)}</dd>
          </div>
        )}
        <div>
          <dt>Interest collected</dt>
          <dd className="num">{usd(token.yieldHarvested)}</dd>
        </div>
        <div>
          <dt>Creator fees earned</dt>
          <dd className="num">{usd(token.creatorEarned)}</dd>
        </div>
        <div>
          <dt>Creator fees not yet claimed</dt>
          <dd className="num">{usd(unclaimed)}</dd>
        </div>
      </dl>
    </section>
  );
}
