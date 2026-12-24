'use client';

import { useState } from 'react';
import { erc20Abi, formatUnits, maxUint160, maxUint256, zeroAddress, type Abi } from 'viem';
import { useAccount, useBalance, useReadContract, useSimulateContract } from 'wagmi';
import { encodeExactInSingle, krakPoolKey, permit2Abi, universalRouterAbi, v4QuoterAbi } from '@krakink/shared';
import { minOut, parseAmount } from '@/lib/amount';
import type { TokenRow } from '@/lib/api';
import { splitTax, taxOf } from '@/lib/curve';
import { ethSwapStep, useEthQuote } from '@/lib/ethPay';
import { nowSec, tokens, usd } from '@/lib/format';
import { deployment, ext, LIVE, stackFor } from '@/lib/net';
import { signaturesNote, useTxRunner, type Step } from '@/lib/tx';
import { SAMPLE_NOTE } from './CurveTrade';
import { statusKind, TradeForm, type NoteKind, type PayWith, type QuoteRow, type Side } from './TradeForm';

const E30 = 10n ** 30n;

/** Trading after the crown: the coin's Uniswap v4 pool, through the official Universal Router and Permit2. */
export function V4Trade({ token }: { token: TokenRow }) {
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
  // With ETH, the pool sees the least USDC the ETH -> USDC swap can return.
  const parsed = eth ? (ethQuote.min ?? 0n) : typed;
  const poll = { refetchInterval: 4000 } as const;

  const key = krakPoolKey(token.address, deployment.quote, stackFor(token).hook);
  const quoteIs0 = key.currency0.toLowerCase() === deployment.quote.toLowerCase();
  const zeroForOne = buying ? quoteIs0 : !quoteIs0;
  const inToken = buying ? deployment.quote : token.address;

  const quoted = useSimulateContract({
    address: ext.v4Quoter,
    abi: v4QuoterAbi,
    functionName: 'quoteExactInputSingle',
    args: [{ poolKey: key, zeroForOne, exactAmount: parsed, hookData: '0x' }],
    // wagmi only simulates with an account; the quoter ignores the sender, so visitors without a wallet still see a quote.
    account: me ?? zeroAddress,
    query: { enabled: LIVE && parsed > 0n, ...poll },
  });
  const { data: allowance } = useReadContract({
    address: inToken,
    abi: erc20Abi,
    functionName: 'allowance',
    args: me ? [me, ext.permit2] : undefined,
    query: { enabled: LIVE && !!me, ...poll },
  });
  const { data: permit } = useReadContract({
    address: ext.permit2,
    abi: permit2Abi,
    functionName: 'allowance',
    args: me ? [me, inToken, ext.universalRouter] : undefined,
    query: { enabled: LIVE && !!me, ...poll },
  });
  const { data: balance } = useReadContract({
    address: inToken,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: me ? [me] : undefined,
    query: { enabled: LIVE && !!me && !eth, ...poll },
  });
  const { data: ethBal } = useBalance({ address: me, query: { enabled: LIVE && !!me && eth, ...poll } });

  // The hook takes the 3% in USDC: before the swap on a buy, after it on a sell.
  let out: bigint | undefined;
  let tax: bigint | undefined;
  if (parsed > 0n) {
    if (LIVE) {
      out = quoted.data?.result[0];
      if (out !== undefined) tax = buying ? taxOf(parsed) : (out * 300n) / 9_700n;
    } else {
      // Sample: no pool to ask, so this is the last price with the fee taken off.
      const p = BigInt(token.priceE18);
      if (buying) {
        tax = taxOf(parsed);
        out = ((parsed - tax) * E30) / p;
      } else {
        const gross = (parsed * p) / E30;
        tax = taxOf(gross);
        out = gross - tax;
      }
    }
  }

  const show = (v: bigint | undefined, asTokens: boolean) => (v === undefined ? '—' : asTokens ? `${tokens(v)} ${token.symbol}` : usd(v));
  const rows: QuoteRow[] = [
    { label: 'You receive', value: show(out, buying), kind: 'main' },
    ...(eth
      ? [
          { label: 'ETH swapped to', value: ethQuote.usdc === undefined ? (ethQuote.failed ? 'No quote' : '—') : usd(ethQuote.usdc) },
          { label: 'Swap on Uniswap v4 (0.30% pool)', value: ethQuote.min === undefined ? '—' : `at least ${usd(ethQuote.min)}`, kind: 'sub' as const },
        ]
      : []),
    { label: 'Trade fee (3%)', value: usd(tax) },
    { label: 'Of which to the creator', value: usd(tax === undefined ? undefined : splitTax(tax).creator), kind: 'sub' },
    { label: 'Least you receive (1% slippage)', value: show(out === undefined ? undefined : minOut(out), buying), kind: 'sub' },
  ];

  const spendBalance = eth ? ethBal?.value : balance;
  const short = spendBalance !== undefined && typed > spendBalance;
  const disabled = !LIVE || !me || busy || parsed === 0n || out === undefined || out === 0n || short;

  /**
   * The transactions this trade takes, in order. Uniswap's standard route: the coin is allowed to Permit2 once (max),
   * Permit2 then lets the Universal Router spend it (renewed every 30 days), then the swap. Also counted in the note.
   */
  function plan(): Step[] | null {
    if (out === undefined || parsed === 0n) return null;
    const now = BigInt(nowSec());
    const steps: Step[] = eth ? [ethSwapStep(typed, parsed)] : [];
    const spends = buying ? 'USDC' : token.symbol;
    if (allowance === undefined || allowance < parsed) {
      steps.push({ label: `Allow ${spends} for Uniswap (one time)`, address: inToken, abi: erc20Abi as Abi, functionName: 'approve', args: [ext.permit2, maxUint256] });
    }
    if (!permit || permit[0] < parsed || BigInt(permit[1]) < now + 600n) {
      steps.push({
        label: 'Allow the Uniswap router (lasts 30 days)',
        address: ext.permit2,
        abi: permit2Abi as Abi,
        functionName: 'approve',
        args: [inToken, ext.universalRouter, maxUint160, Number(now + 30n * 86_400n)],
      });
    }
    const swap = encodeExactInSingle({ key, zeroForOne, amountIn: parsed, minAmountOut: minOut(out), deadline: now + 1200n });
    steps.push({
      label: buying ? 'Buy' : 'Sell',
      address: ext.universalRouter,
      abi: universalRouterAbi as Abi,
      functionName: 'execute',
      args: [swap.commands, swap.inputs, swap.deadline],
    });
    return steps;
  }
  const steps = plan();

  function submit() {
    const s = plan();
    if (!s || disabled) return;
    run(s).then((r) => r && setAmount(''));
  }

  let note: string | undefined;
  let noteKind: NoteKind | undefined;
  if (!LIVE) note = `${SAMPLE_NOTE} The figure is worked out from the last price.`;
  else if (!me) note = 'Connect a wallet to trade.';
  else if (status) {
    note = status;
    noteKind = statusKind(tx.kind);
  } else if (short) {
    note = 'That is more than your balance.';
    noteKind = 'warn';
  } else if (quoted.isError && parsed > 0n) {
    note = 'The pool cannot fill this size.';
    noteKind = 'warn';
  } else note = steps ? `Trades on Uniswap v4. ${signaturesNote(steps)}` : 'Trades on Uniswap v4.';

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
