'use client';

import { useState } from 'react';
import { decodeErrorResult, parseAbi, type Abi, type Address, type ContractFunctionArgs, type ContractFunctionName, type Hash, type Hex, type TransactionReceipt } from 'viem';
import { useAccount, useConfig, usePublicClient, useSwitchChain } from 'wagmi';
import { getWalletClient } from 'wagmi/actions';
import { krakCurveAbi, krakDirectLauncherAbi, krakFactoryAbi, krakFlexStakeAbi, krakV4HookAbi } from '@krakink/shared';
import { chain, IS_FORK, txUrl } from './net';

export type Step = {
  label: string;
  address: Address;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
  /** ETH sent with the call (pay with ETH). */
  value?: bigint;
  /** Fixed gas limit, for calls whose estimate would leave out an inner try/catch (the graduating buy). */
  gas?: bigint;
  /** Said when a LATER step fails after this one went through, e.g. the ETH swap left USDC in the wallet. */
  leavesNote?: string;
  /** What it means when this step is mined but reverts. Buys, sells and swaps get a price-moved sentence by default. */
  revertNote?: string;
};

/** idle: nothing to report (or a plain note set from outside) · busy: running · done: every step succeeded · error: stopped. */
export type TxKind = 'idle' | 'busy' | 'done' | 'error';

const WALLET_NETWORK = IS_FORK ? 'the local Ink fork' : 'Ink';
export const SWITCH_NOTE = `Switch your wallet to ${WALLET_NETWORK}.`;
const TRADE_REVERT = 'The transaction failed on-chain, usually because the price moved more than 1%. Nothing was bought or sold.';
const OTHER_REVERT = 'The transaction failed on-chain. Nothing changed apart from the network fee.';
const SLIPPAGE = 'The price moved more than 1% before your trade went through. Nothing was bought or sold. Try again.';
const EXPIRED = 'The trade took too long and expired. Try again.';

/** Contract errors in plain words. Names come from our ABIs and the Uniswap/Permit2/OpenZeppelin errors below. */
const BY_ERROR: Record<string, string> = {
  Slippage: SLIPPAGE,
  V4TooLittleReceived: SLIPPAGE,
  V4TooMuchRequested: SLIPPAGE,
  PriceLimitAlreadyExceeded: SLIPPAGE,
  PriceLimitOutOfBounds: SLIPPAGE,
  TransactionDeadlinePassed: EXPIRED,
  DeadlinePassed: EXPIRED,
  BelowMinTrade: 'This amount is below the smallest trade.',
  DevBuyTooLarge: 'Your first buy is over the 5% limit.',
  GasTooLow: 'Network fee limit too low, try again.',
  InsufficientStake: 'That is more than you have staked.',
  CurveGraduated: 'This coin was just crowned. Reload the page to trade it on Uniswap.',
  ZeroOutput: 'This amount is too small to get anything back.',
  SellExceedsSold: 'That is more than the curve can buy back.',
  LiquidityUnavailable: 'The reserve cannot pay this out right now. Try a smaller amount or try again later.',
  ERC20InsufficientBalance: 'Not enough balance for this.',
  AllowanceExpired: 'The Uniswap permission ran out. Try again to renew it.',
  InsufficientAllowance: 'The Uniswap permission is too small. Try again to renew it.',
};

/** Every custom error we can name: our contracts plus the ones Uniswap v4, the Universal Router and Permit2 revert with. */
const ERRORS: Abi = [
  ...[krakCurveAbi, krakFactoryAbi, krakDirectLauncherAbi, krakFlexStakeAbi, krakV4HookAbi].flatMap((a) => (a as Abi).filter((x) => x.type === 'error')),
  ...parseAbi([
    'error V4TooLittleReceived(uint256 minAmountOutReceived, uint256 amountReceived)',
    'error V4TooMuchRequested(uint256 maxAmountInRequested, uint256 amountRequested)',
    'error PriceLimitAlreadyExceeded(uint160 sqrtPriceCurrentX96, uint160 sqrtPriceLimitX96)',
    'error PriceLimitOutOfBounds(uint160 sqrtPriceLimitX96)',
    'error TransactionDeadlinePassed()',
    'error DeadlinePassed(uint256 deadline)',
    'error WrappedError(address target, bytes4 selector, bytes reason, bytes details)',
    'error AllowanceExpired(uint256 deadline)',
    'error InsufficientAllowance(uint256 amount)',
    'error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)',
  ]),
];

/** Name of a custom error from raw revert data; looks one level into Uniswap's WrappedError (hook reverts). */
function errorName(data: Hex | undefined): string | undefined {
  if (!data || data.length < 10) return undefined;
  try {
    const d = decodeErrorResult({ abi: ERRORS, data });
    if (d.errorName === 'WrappedError') return errorName((d.args as readonly unknown[])[2] as Hex) ?? 'WrappedError';
    return d.errorName;
  } catch {
    return undefined;
  }
}

type Err = { name?: string; code?: unknown; shortMessage?: string; message?: string; cause?: unknown };

/** Any wallet, RPC or contract error as one short sentence. Pass the step to word "not enough ETH" right for ETH payments. */
export function friendlyError(e: unknown, step?: Pick<Step, 'value'>): string {
  const all: Err[] = [];
  for (let x = e as Err | undefined, i = 0; x && i < 10; x = x.cause as Err | undefined, i++) all.push(x);
  const has = (name: string) => all.some((x) => x.name === name);
  const text = all.map((x) => `${x.shortMessage ?? ''} ${x.message ?? ''}`).join(' ');

  if (has('UserRejectedRequestError') || all.some((x) => x.code === 4001) || /user (rejected|denied|cancel)|rejected by user|request rejected|user cancel/i.test(text)) {
    return 'You cancelled in your wallet.';
  }
  if (has('ChainMismatchError') || has('ConnectorChainMismatchError') || has('ChainNotConfiguredError') || /does not match the target chain/i.test(text)) {
    return SWITCH_NOTE;
  }
  if (has('ProviderNotFoundError') || has('ConnectorNotFoundError')) return "No wallet found in this browser. Open this site in your wallet app's browser.";
  if (has('ConnectorNotConnectedError') || has('ConnectorAccountNotFoundError')) return 'Connect a wallet first.';
  if (has('InsufficientFundsError') || /insufficient funds/i.test(text)) {
    return step?.value ? 'Not enough ETH to pay this and the network fee.' : 'Not enough ETH for the network fee.';
  }

  const reverted = all.find((x) => x.name === 'ContractFunctionRevertedError') as
    | (Err & { data?: { errorName?: string; args?: readonly unknown[] }; raw?: Hex; reason?: string; signature?: Hex })
    | undefined;
  if (reverted) {
    let name = reverted.data?.errorName;
    if (name === 'WrappedError') name = errorName(reverted.data?.args?.[2] as Hex) ?? name;
    name ??= errorName(reverted.raw);
    if (name && BY_ERROR[name]) return BY_ERROR[name];
    if (reverted.reason) return /exceeds balance/i.test(reverted.reason) ? 'Not enough balance for this.' : `This would fail: ${reverted.reason}.`;
    if (name) return `This would fail (${name}).`;
  }
  if (/exceeds balance/i.test(text)) return 'Not enough balance for this.';
  const short = all[0]?.shortMessage ?? all[0]?.message;
  return short ? `Failed: ${short.split('\n')[0]}` : 'Something went wrong. Try again.';
}

/** "3 signatures: swap ETH to USDC, approve USDC, buy." */
export function signaturesNote(steps: Pick<Step, 'label'>[]): string {
  if (steps.length === 0) return '';
  const names = steps.map((s) => s.label.charAt(0).toLowerCase() + s.label.slice(1)).join(', ');
  return `${steps.length} signature${steps.length === 1 ? '' : 's'}: ${names}.`;
}

/** A step that was mined but reverted. */
class Reverted extends Error {
  step: Step;
  constructor(step: Step) {
    super('reverted');
    this.step = step;
  }
}

const isTrade = (s: Step) => s.functionName === 'buy' || s.functionName === 'sell' || s.functionName === 'execute';

/**
 * Runs one or more contract writes in order (approve, then action), waiting for each receipt.
 * Every call is simulated first, so a revert shows its reason before the wallet is asked to sign.
 * A receipt that says "reverted" stops the run. `run()` resolves to the receipts, or null on any failure.
 *
 * `status` stays a plain sentence for any page to show; `kind` / `error` say whether it is a failure,
 * and `hash` / `url` point at the last transaction once it is done (`url` only where there is an explorer).
 */
export function useTxRunner() {
  const pub = usePublicClient();
  const config = useConfig();
  const { isConnected, chainId } = useAccount();
  const { mutateAsync: switchChain } = useSwitchChain();
  const [status, setText] = useState<string>('');
  const [kind, setKind] = useState<TxKind>('idle');
  const [hash, setHash] = useState<Hash | undefined>();
  const [busy, setBusy] = useState(false);

  /** Shows a sentence from outside the runner. Pass `error` to style it as a failure; '' clears it. */
  function setStatus(text: string, error = false) {
    setText(text);
    setKind(error ? 'error' : 'idle');
    setHash(undefined);
  }

  async function run(steps: Step[]): Promise<TransactionReceipt[] | null> {
    if (busy) return null;
    const fail = (text: string) => {
      setText(text);
      setKind('error');
      return null;
    };
    setHash(undefined);
    if (!pub || !isConnected) return fail('Connect a wallet first.');
    setBusy(true);
    setKind('busy');
    const receipts: TransactionReceipt[] = [];
    const notes: string[] = [];
    let current: Step | undefined;
    try {
      // The wallet must be on the app's chain, or the signed transaction would go somewhere else.
      if (chainId !== chain.id) {
        setText(`Switch your wallet to ${WALLET_NETWORK} to continue…`);
        try {
          await switchChain({ chainId: chain.id });
        } catch (e) {
          const msg = friendlyError(e);
          return fail(msg === 'You cancelled in your wallet.' ? `${msg} ${SWITCH_NOTE}` : SWITCH_NOTE);
        }
      }
      const wallet = await getWalletClient(config, { chainId: chain.id });

      for (const [i, s] of steps.entries()) {
        current = s;
        const n = `${i + 1}/${steps.length}: ${s.label}`;
        setText(`${n}. Confirm in your wallet…`);
        const call = {
          account: wallet.account,
          address: s.address,
          abi: s.abi,
          functionName: s.functionName as ContractFunctionName,
          args: s.args as ContractFunctionArgs,
          value: s.value,
        };
        const { request } = await pub.simulateContract(call as Parameters<NonNullable<typeof pub>['simulateContract']>[0]);
        // 30% headroom over the estimate: the curve calls Tydro inside try/catch, and a limit cut to the exact
        // estimate can starve those inner calls when Tydro's interest index moves between estimate and block.
        const gas = s.gas ?? ((await pub.estimateContractGas(call as Parameters<NonNullable<typeof pub>['estimateContractGas']>[0])) * 13n) / 10n;
        const sent = await wallet.writeContract({ ...(request as Parameters<typeof wallet.writeContract>[0]), gas });
        setText(`${n}. Waiting for the network…`);
        const receipt = await pub.waitForTransactionReceipt({ hash: sent });
        if (receipt.status !== 'success') {
          setHash(sent);
          throw new Reverted(s);
        }
        receipts.push(receipt);
        if (s.leavesNote) notes.push(s.leavesNote);
      }
      setText('Done.');
      setKind('done');
      setHash(receipts.at(-1)?.transactionHash);
      return receipts;
    } catch (e) {
      const msg = e instanceof Reverted ? (e.step.revertNote ?? (isTrade(e.step) ? TRADE_REVERT : OTHER_REVERT)) : friendlyError(e, current);
      return fail([msg, ...notes].join(' '));
    } finally {
      setBusy(false);
    }
  }

  return { run, status, busy, setStatus, kind, error: kind === 'error', hash, url: txUrl(hash) };
}
