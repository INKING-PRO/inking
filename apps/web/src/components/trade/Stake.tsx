'use client';

import { useState } from 'react';
import { erc20Abi, formatUnits, type Abi } from 'viem';
import { useAccount, useReadContract } from 'wagmi';
import { krakFlexStakeAbi } from '@krakink/shared';
import { cleanAmount, parseAmount } from '@/lib/amount';
import type { TokenRow } from '@/lib/api';
import { tokens, usd } from '@/lib/format';
import { LIVE, stackFor } from '@/lib/net';
import { sampleStaked } from '@/lib/sample';
import { useTxRunner } from '@/lib/tx';
import { SAMPLE_NOTE } from './CurveTrade';
import { statusKind, TxNote, type NoteKind } from './TradeForm';

/** Stake the coin to earn the 0.5% share of its trades, in USDC. */
export function Stake({ token }: { token: TokenRow }) {
  const { address: me } = useAccount();
  const [amount, setAmount] = useState('');
  // Why the last click did nothing (more than the balance or the stake). Cleared by any new amount.
  const [blocked, setBlocked] = useState('');
  const tx = useTxRunner();
  const { run, status, busy, setStatus } = tx;
  const parsed = parseAmount(amount, 18);

  // A coin of the second Direct launcher stakes in the second staking contract.
  const stakeAt = stackFor(token).stake;
  const stake = { address: stakeAt, abi: krakFlexStakeAbi } as const;
  const mine = { enabled: LIVE && !!me, refetchInterval: 5000 } as const;
  const { data: pool } = useReadContract({ ...stake, functionName: 'pools', args: [token.address], query: { enabled: LIVE, refetchInterval: 5000 } });
  const { data: position } = useReadContract({ ...stake, functionName: 'positions', args: me ? [token.address, me] : undefined, query: mine });
  const { data: pending } = useReadContract({ ...stake, functionName: 'pending', args: me ? [token.address, me] : undefined, query: mine });
  const { data: wallet } = useReadContract({ address: token.address, abi: erc20Abi, functionName: 'balanceOf', args: me ? [me] : undefined, query: mine });

  const total = LIVE ? pool?.[0] : sampleStaked(token.address);
  const staked = position?.[0];
  const off = !LIVE || !me || busy;
  const abi = krakFlexStakeAbi as Abi;

  const edit = (v: string) => {
    setAmount(v);
    setBlocked('');
    if (!busy && status) setStatus('');
  };

  function doStake() {
    if (wallet !== undefined && parsed > wallet) return setBlocked(`That is more than your balance (${tokens(wallet)} ${token.symbol}).`);
    run([
      { label: `Approve ${token.symbol}`, address: token.address, abi: erc20Abi as Abi, functionName: 'approve', args: [stakeAt, parsed] },
      { label: 'Stake', address: stakeAt, abi, functionName: 'stake', args: [token.address, parsed] },
    ]).then((r) => r && setAmount(''));
  }
  function doUnstake() {
    if (staked !== undefined && parsed > staked) return setBlocked(`That is more than you have staked (${tokens(staked)} ${token.symbol}).`);
    run([{ label: 'Unstake', address: stakeAt, abi, functionName: 'unstake', args: [token.address, parsed] }]).then((r) => r && setAmount(''));
  }
  const doClaim = () => run([{ label: 'Claim rewards', address: stakeAt, abi, functionName: 'claim', args: [token.address] }]);

  let note = 'Stakers share 0.5% of every swap on Uniswap, paid in USDC. No lock: unstake any time.';
  let kind: NoteKind | undefined;
  if (!LIVE) note = SAMPLE_NOTE;
  else if (!me) note = 'Connect a wallet to stake.';
  else if (blocked) {
    note = blocked;
    kind = 'warn';
  } else if (status) {
    note = status;
    kind = statusKind(tx.kind);
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Stake {token.symbol}</h2>
      </div>
      <dl className="kv">
        <div>
          <dt>Staked by everyone</dt>
          <dd className="num">{tokens(total)}</dd>
        </div>
        <div>
          <dt>In your wallet</dt>
          <dd className="num">{tokens(wallet)}</dd>
        </div>
        <div>
          <dt>Your stake</dt>
          <dd className="num">{tokens(staked)}</dd>
        </div>
        <div>
          <dt>Your rewards</dt>
          <dd className="num">{usd(pending)}</dd>
        </div>
      </dl>
      <div className="stake-form">
        <label className="amount">
          <input
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            aria-label={`Amount of ${token.symbol}`}
            value={amount}
            onChange={(e) => edit(cleanAmount(e.target.value))}
          />
          <span>{token.symbol}</span>
        </label>
        <div className="stake-max">
          <button type="button" className="btn sm" disabled={off || !wallet} onClick={() => wallet && edit(formatUnits(wallet, 18))}>
            Max to stake
          </button>
          <button type="button" className="btn sm" disabled={off || !staked} onClick={() => staked && edit(formatUnits(staked, 18))}>
            Max to unstake
          </button>
        </div>
        <div className="btn-row">
          <button type="button" className="btn primary" disabled={off || parsed === 0n} onClick={doStake}>
            Stake
          </button>
          <button type="button" className="btn" disabled={off || parsed === 0n || !staked} onClick={doUnstake}>
            Unstake
          </button>
          <button type="button" className="btn" disabled={off || !pending} onClick={doClaim}>
            Claim
          </button>
        </div>
        <TxNote text={note} kind={kind} url={status && !blocked ? tx.url : undefined} />
      </div>
    </section>
  );
}
