'use client';

import { formatUnits } from 'viem';
import { cleanAmount } from '@/lib/amount';
import { ethAmount, tokens, usdc } from '@/lib/format';
import type { TxKind } from '@/lib/tx';
import { BrandLogo } from '../Logos';

export type Side = 'buy' | 'sell';
export type PayWith = 'USDC' | 'ETH';
export type QuoteRow = { label: string; value: string; kind?: 'main' | 'sub' };
/** error: a failed transaction (read out at once) · warn: the form cannot go ahead yet · done: it went through. */
export type NoteKind = 'error' | 'warn' | 'done';

/** The tx runner's state as a note kind. */
export const statusKind = (k: TxKind): NoteKind | undefined => (k === 'error' ? 'error' : k === 'done' ? 'done' : undefined);

/** The line under a form: hints, progress, failures (role="alert") and, once mined, a link to the explorer. */
export function TxNote({ text, kind, url }: { text?: string; kind?: NoteKind; url?: string }) {
  if (!text) return null;
  const link = url && (
    <>
      {' '}
      <a className="tx-link" href={url} target="_blank" rel="noopener noreferrer">
        View on explorer
      </a>
    </>
  );
  if (kind === 'error') {
    return (
      <p className="hint is-error" role="alert">
        {text}
        {link}
      </p>
    );
  }
  return (
    <p className={`hint${kind === 'warn' ? ' is-warn' : kind === 'done' ? ' is-done' : ''}`} aria-live="polite">
      {text}
      {link}
    </p>
  );
}

const BUY_PRESETS = ['10', '50', '100', '500'];
const ETH_PRESETS = ['0.01', '0.05', '0.1', '0.25'];
const SELL_PRESETS = ['100000', '1000000', '5000000', '10000000'];
const SELL_SHARES = [25n, 50n, 75n, 100n];

type Props = {
  symbol: string;
  side: Side;
  onSide: (s: Side) => void;
  amount: string;
  onAmount: (v: string) => void;
  /** What a buy is paid with. Omit to offer USDC only. */
  payWith?: PayWith;
  onPayWith?: (p: PayWith) => void;
  /** Wallet balance of whatever is being spent: USDC or ETH when buying, the coin when selling. */
  balance?: bigint;
  rows: QuoteRow[];
  action: string;
  disabled: boolean;
  onSubmit: () => void;
  note?: string;
  noteKind?: NoteKind;
  /** Explorer link for the transaction the note is about. */
  txUrl?: string;
};

/** The buy and sell form. It only draws and collects; the quote and the transaction belong to its parent. */
export function TradeForm({ symbol, side, onSide, amount, onAmount, payWith = 'USDC', onPayWith, balance, rows, action, disabled, onSubmit, note, noteKind, txUrl }: Props) {
  const buying = side === 'buy';
  const eth = buying && payWith === 'ETH';
  const flip = (s: Side) => {
    if (s === side) return;
    onSide(s);
    onAmount('');
  };
  const unit = buying ? payWith : symbol;
  const showBalance = balance === undefined ? null : eth ? ethAmount(balance) : buying ? usdc(balance) : `${tokens(balance)} ${symbol}`;

  return (
    <form
      className="trade"
      onSubmit={(e) => {
        e.preventDefault();
        if (!disabled) onSubmit();
      }}
    >
      <div className="sides" role="group" aria-label="Buy or sell">
        <button type="button" className="buy" aria-pressed={buying} onClick={() => flip('buy')}>
          Buy
        </button>
        <button type="button" className="sell" aria-pressed={!buying} onClick={() => flip('sell')}>
          Sell
        </button>
      </div>

      {buying && onPayWith && (
        <div className="pay-with" role="group" aria-label="Pay with">
          <span className="muted">Pay with</span>
          {(['USDC', 'ETH'] as const).map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={payWith === p}
              onClick={() => {
                if (p === payWith) return;
                onPayWith(p);
                onAmount('');
              }}
            >
              <BrandLogo name={p === 'USDC' ? 'usdc' : 'eth'} size={16} decorative />
              {p}
            </button>
          ))}
        </div>
      )}

      <label className="field">
        <span className="field-top">
          <span>{buying ? 'You pay' : 'You sell'}</span>
          {showBalance && <span className="num">Balance {showBalance}</span>}
        </span>
        <span className="amount">
          <input inputMode="decimal" autoComplete="off" placeholder="0" value={amount} onChange={(e) => onAmount(cleanAmount(e.target.value))} />
          <span className="unit">
            {buying && <BrandLogo name={payWith === 'USDC' ? 'usdc' : 'eth'} size={18} decorative />}
            {unit}
          </span>
        </span>
      </label>

      <div className="presets">
        {buying
          ? (eth ? ETH_PRESETS : BUY_PRESETS).map((p) => (
              <button key={p} type="button" className="num" onClick={() => onAmount(p)}>
                {eth ? `${p} ETH` : `$${p}`}
              </button>
            ))
          : balance !== undefined
            ? SELL_SHARES.map((p) => (
                <button key={p} type="button" className="num" disabled={balance === 0n} onClick={() => onAmount(formatUnits((balance * p) / 100n, 18))}>
                  {p === 100n ? 'Max' : `${p}%`}
                </button>
              ))
            : SELL_PRESETS.map((p) => (
                <button key={p} type="button" className="num" onClick={() => onAmount(p)}>
                  {tokens(BigInt(p) * 10n ** 18n)}
                </button>
              ))}
      </div>

      <dl className="quote">
        {rows.map((r) => (
          <div key={r.label} className={r.kind}>
            <dt>{r.label}</dt>
            <dd className="num">{r.value}</dd>
          </div>
        ))}
      </dl>

      <button type="submit" className="btn primary lg wide" disabled={disabled}>
        {action}
      </button>
      <TxNote text={note} kind={noteKind} url={txUrl} />
    </form>
  );
}
