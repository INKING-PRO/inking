'use client';

import { useState } from 'react';
import { erc20Abi, formatUnits, type Abi } from 'viem';
import { useAccount, useBalance, useReadContract } from 'wagmi';
import { krakCurveAbi } from '@krakink/shared';
import { minOut, parseAmount, virtualQuoteOf } from '@/lib/amount';
import type { TokenRow } from '@/lib/api';
import { previewBuy, previewSell, splitTax } from '@/lib/curve';
import { ethSwapStep, useEthQuote } from '@/lib/ethPay';
import { tokens, usd } from '@/lib/format';
import { CURVE_SUPPLY, deployment, LIVE } from '@/lib/net';
import { signaturesNote, useTxRunner, type Step } from '@/lib/tx';
import { statusKind, TradeForm, TxNote, type NoteKind, type PayWith, type QuoteRow, type Side } from './TradeForm';

export const SAMPLE_NOTE = 'Sample data: trading turns on once contracts are deployed.';

/**
 * The buy that takes the curve to its end also moves the liquidity to Uniswap, inside a try/catch.
 * A wallet's gas estimate would leave that part out, so this buy gets a fixed limit with room for it
 * (the move itself is about 0.7M gas). Unused gas is not charged.
 */
const GRADUATING_BUY_GAS = 2_000_000n;

/** Trading while the coin is still on its curve. A buy can be paid in USDC or in ETH (swapped to USDC first). */
export function CurveTrade({ token }: { token: TokenRow }) {
  const { address: me } = useAccount();
  const [side, setSide] = useState<Side>('buy');
  const [payWith, setPayWith] = useState<PayWith>('USDC');
  const [amount, setAmount] = useState('');
  const tx = useTxRunner();
  const { run, status, busy, setStatus } = tx;
  // A new amount clears the last result, so an old "Done." or failure never sits under a different trade.
  const edit = (v: string) => {
    setAmount(v);
    if (!busy && status) setStatus('');
  };

  const buying = side === 'buy';
  const eth = buying && payWith === 'ETH';
  const typed = parseAmount(amount, buying ? (eth ? 18 : 6) : 18);
  const ethQuote = useEthQuote(eth ? typed : 0n);
  // What actually reaches the curve: the USDC typed, or the least USDC the ETH swap can return.
  const parsed = eth ? (ethQuote.min ?? 0n) : typed;
  const poll = { refetchInterval: 4000 } as const;

  const { data: graduated } = useReadContract({
    address: token.curve,
    abi: krakCurveAbi,
    functionName: 'graduated',
    query: { enabled: LIVE, ...poll },
  });
  const { data: buyQuote } = useReadContract({
    address: token.curve,
    abi: krakCurveAbi,
    functionName: 'quoteBuy',
    args: [parsed],
    query: { enabled: LIVE && buying && parsed > 0n, ...poll },
  });
  const { data: sellQuote } = useReadContract({
    address: token.curve,
    abi: krakCurveAbi,
    functionName: 'quoteSell',
    args: [parsed],
    query: { enabled: LIVE && !buying && parsed > 0n, ...poll },
  });
  const { data: balance } = useReadContract({
    address: buying ? deployment.quote : token.address,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: me ? [me] : undefined,
    query: { enabled: LIVE && !!me && !eth, ...poll },
  });
  const { data: ethBal } = useBalance({ address: me, query: { enabled: LIVE && !!me && eth, ...poll } });
  // The curve refuses buys below this (BelowMinTrade). Checked here, before any ETH is swapped.
  const { data: minTrade } = useReadContract({ address: token.curve, abi: krakCurveAbi, functionName: 'minTrade', query: { enabled: LIVE } });

  // Reached the target but the move to Uniswap has not been sent yet: anyone can send it.
  if (token.status === 'GRADUATED' || graduated) {
    return (
      <div className="trade">
        <h3>Crowned</h3>
        <p className="hint">This coin reached its target. One transaction moves its liquidity to Uniswap v4, and trading carries on there. Anyone can send it.</p>
        <button
          type="button"
          className="btn primary lg wide"
          disabled={!LIVE || !me || busy}
          onClick={() => run([{ label: 'Move liquidity to Uniswap', address: token.curve, abi: krakCurveAbi as Abi, functionName: 'migrate' }])}
        >
          Move to Uniswap
        </button>
        <TxNote
          text={!LIVE ? SAMPLE_NOTE : !me ? 'Connect a wallet first.' : status}
          kind={LIVE && me ? statusKind(tx.kind) : undefined}
          url={LIVE && me ? tx.url : undefined}
        />
      </div>
    );
  }

  // Live: the contract's own quote. Sample: the same curve math, worked out here.
  let out: bigint | undefined;
  let tax: bigint | undefined;
  let used: bigint | undefined;
  if (parsed > 0n) {
    if (LIVE) {
      if (buying && buyQuote) [out, tax, used] = buyQuote;
      if (!buying && sellQuote) [out, tax] = sellQuote;
    } else {
      const vq = virtualQuoteOf(token);
      [out, tax] = buying ? previewBuy(BigInt(token.tokensSold), parsed, vq) : previewSell(BigInt(token.tokensSold), parsed, vq);
    }
  }

  const show = (v: bigint | undefined, asTokens: boolean) => (v === undefined ? '—' : asTokens ? `${tokens(v)} ${token.symbol}` : usd(v));
  const rows: QuoteRow[] = [{ label: 'You receive', value: show(out, buying), kind: 'main' }];
  if (eth) {
    rows.push({ label: 'ETH swapped to', value: ethQuote.usdc === undefined ? (ethQuote.failed ? 'No quote' : '—') : usd(ethQuote.usdc) });
    rows.push({ label: 'Swap on Uniswap v4 (0.30% pool)', value: ethQuote.min === undefined ? '—' : `at least ${usd(ethQuote.min)}`, kind: 'sub' });
  }
  rows.push({ label: 'Trade fee (3%)', value: usd(tax) });
  rows.push({ label: 'Of which to the creator', value: usd(tax === undefined ? undefined : splitTax(tax).creator), kind: 'sub' });
  rows.push({ label: 'Least you receive (1% slippage)', value: show(out === undefined ? undefined : minOut(out), buying), kind: 'sub' });
  // The buy that sells out the curve only takes what it needs; the contract leaves the rest with the buyer.
  if (used !== undefined && used < parsed) {
    rows.splice(
      1,
      0,
      { label: 'Used (this buy sells out the curve and crowns the coin)', value: usd(used) },
      { label: eth ? 'The rest stays in your wallet, as USDC' : 'The rest stays in your wallet', value: usd(parsed - used), kind: 'sub' },
    );
  }

  const spendBalance = eth ? ethBal?.value : balance;
  const short = spendBalance !== undefined && typed > spendBalance;
  const belowMin = LIVE && buying && minTrade !== undefined && parsed > 0n && parsed < minTrade;
  const crowns = buying && out !== undefined && BigInt(token.tokensSold) + out >= CURVE_SUPPLY;
  const disabled = !LIVE || !me || busy || parsed === 0n || out === undefined || out === 0n || short || belowMin;

  /** The transactions this trade takes, in order. Also counted in the note under the button. */
  function plan(): Step[] | null {
    if (out === undefined || parsed === 0n) return null;
    const spend = buying ? deployment.quote : token.address;
    return [
      ...(eth ? [ethSwapStep(typed, parsed)] : []),
      { label: `Approve ${buying ? 'USDC' : token.symbol}`, address: spend, abi: erc20Abi as Abi, functionName: 'approve', args: [token.curve, parsed] },
      {
        label: crowns ? 'Buy and crown the coin' : buying ? 'Buy' : 'Sell',
        address: token.curve,
        abi: krakCurveAbi as Abi,
        functionName: side,
        args: [parsed, minOut(out)],
        gas: crowns ? GRADUATING_BUY_GAS : undefined,
      },
    ];
  }
  const steps = plan();

  function submit() {
    const s = plan();
    if (!s || disabled) return;
    run(s).then((r) => r && setAmount(''));
  }

  let note: string | undefined;
  let noteKind: NoteKind | undefined;
  if (!LIVE) note = `${SAMPLE_NOTE}${eth ? ' The ETH price above is live from Uniswap on Ink.' : ''}`;
  else if (!me) note = 'Connect a wallet to trade.';
  else if (status) {
    note = status;
    noteKind = statusKind(tx.kind);
  } else if (short) {
    note = 'That is more than your balance.';
    noteKind = 'warn';
  } else if (belowMin) {
    note = `This amount is below the smallest trade (${usd(minTrade)}).`;
    noteKind = 'warn';
  } else if (steps) note = signaturesNote(steps);

  return (
    <TradeForm
      symbol={token.symbol}
      side={side}
      onSide={setSide}
      amount={amount}
      onAmount={edit}
      payWith={payWith}
      onPayWith={setPayWith}
      balance={spendBalance}
      rows={rows}
      action={`${buying ? 'Buy' : 'Sell'} ${token.symbol}${eth && typed > 0n ? ` with ${Number(formatUnits(typed, 18))} ETH` : ''}`}
      disabled={disabled}
      onSubmit={submit}
      note={note}
      noteKind={noteKind}
      txUrl={LIVE && me && status ? tx.url : undefined}
    />
  );
}
