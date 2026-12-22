'use client';

import { useEffect, useRef, useState } from 'react';
import { erc20Abi } from 'viem';
import { useAccount, useBalance, useConnect, useConnectors, useDisconnect, useReadContract, useSwitchChain, type Connector } from 'wagmi';
import { ethAmount, short, usdc } from '@/lib/format';
import { chain, deployment, IS_FORK, LIVE } from '@/lib/net';
import { friendlyError, SWITCH_NOTE } from '@/lib/tx';
import { Icon } from './Icons';

/** A wallet the browser itself provides (an extension, or the browser inside a wallet app). */
function hasBrowserWallet(connectors: readonly Connector[]) {
  if (typeof window === 'undefined') return true;
  return !!(window as { ethereum?: unknown }).ethereum || connectors.some((c) => c.type === 'injected' && c.id !== 'injected');
}

/** Wallet button with a small popover that grows from the button's corner. */
export function Connect() {
  const { address, isConnected, chainId } = useAccount();
  const connectors = useConnectors();
  const { mutateAsync: connect } = useConnect();
  const { disconnect } = useDisconnect();
  const { mutateAsync: switchChain, isPending: switching } = useSwitchChain();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);

  const on = LIVE && isConnected;
  const wrongChain = on && chainId !== chain.id;
  const read = { enabled: on && !wrongChain, refetchInterval: 4000 } as const;
  const { data: balance } = useReadContract({
    address: deployment.quote,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: address ? [address] : undefined,
    query: read,
  });
  // ETH pays the network fee on Ink, so it is worth seeing next to the USDC.
  const { data: eth } = useBalance({ address, query: read });

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      btn.current?.focus();
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  async function copy() {
    if (!address) return;
    await navigator.clipboard?.writeText(address).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  }

  async function use(c: Connector) {
    setError('');
    setWaiting(true);
    try {
      await connect({ connector: c });
      setOpen(false);
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setWaiting(false);
    }
  }

  async function toInk() {
    setError('');
    try {
      await switchChain({ chainId: chain.id });
    } catch (e) {
      const msg = friendlyError(e);
      setError(msg === 'You cancelled in your wallet.' ? `${msg} ${SWITCH_NOTE}` : SWITCH_NOTE);
      setOpen(true);
    }
  }

  const browserWallet = open && hasBrowserWallet(connectors);
  const offered = connectors.filter((c) => browserWallet || c.id !== 'injected');
  const label = wrongChain ? 'Switch to Ink' : on ? `Wallet ${short(address)}` : 'Connect wallet';

  return (
    <div className="connect" ref={box}>
      {on && !wrongChain && balance !== undefined && (
        <span className="connect-bal num">
          {usdc(balance)}
          {eth && <span className="connect-eth"> · {ethAmount(eth.value)}</span>}
        </span>
      )}
      {wrongChain ? (
        <button ref={btn} type="button" className="btn soft connect-switch" aria-label={label} disabled={switching} onClick={toInk}>
          <Icon name="wallet" size={16} />
          <span>{switching ? 'Switching…' : 'Switch to Ink'}</span>
        </button>
      ) : (
        <button
          ref={btn}
          type="button"
          className={on ? 'btn' : 'btn dark'}
          aria-label={label}
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={() => {
            setError('');
            setOpen((v) => !v);
          }}
        >
          <Icon name="wallet" size={16} />
          {on ? <span className="num">{short(address)}</span> : <span className="connect-label">Connect wallet</span>}
        </button>
      )}
      {open && (
        <div className="pop" role="dialog" aria-label="Wallet">
          {!LIVE ? (
            <>
              <strong>Wallets are off in sample mode</strong>
              <p>Nothing is deployed yet, so there is nothing to sign. Wallets turn on with the first test deployment.</p>
            </>
          ) : on ? (
            <>
              {wrongChain ? (
                <p>Your wallet is on another network. {IS_FORK ? 'Switch it to the local Ink fork.' : 'Switch it to Ink.'}</p>
              ) : (
                <dl className="wallet-bals">
                  <div>
                    <dt>USDC</dt>
                    <dd className="num">{usdc(balance)}</dd>
                  </div>
                  <div>
                    <dt>ETH for network fees</dt>
                    <dd className="num">{eth ? ethAmount(eth.value) : '—'}</dd>
                  </div>
                </dl>
              )}
              {!wrongChain && eth?.value === 0n && <p className="wallet-hint">You need a little ETH on Ink to pay network fees.</p>}
              <button type="button" className="pop-item" onClick={copy}>
                {copied ? 'Copied' : 'Copy address'}
              </button>
              <button
                type="button"
                className="pop-item"
                onClick={() => {
                  disconnect();
                  setOpen(false);
                }}
              >
                Disconnect
              </button>
            </>
          ) : (
            <>
              <span className="micro">Connect with</span>
              {offered.map((c) => {
                const dev = c.type === 'mock';
                return (
                  <button type="button" key={c.uid} className="pop-item" disabled={waiting} onClick={() => use(c)}>
                    {dev ? 'Dev wallet' : c.name === 'Injected' ? 'Browser wallet' : c.name}
                    <small>{dev ? 'Test funds on the local fork' : IS_FORK ? 'Switch it to the local fork' : 'Ink mainnet'}</small>
                  </button>
                );
              })}
              {!browserWallet && <p className="wallet-hint">No wallet in this browser. Open this site in your wallet app&apos;s browser.</p>}
              {waiting && <p className="wallet-hint">Confirm in your wallet…</p>}
            </>
          )}
          {error && (
            <p className="wallet-err" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
