'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPublicClient, createWalletClient, custom, http, parseAbi, type EIP1193Provider } from 'viem';
import { ink } from 'viem/chains';
import { findDeployment, hookStacks } from '@krakink/shared';
import { usd } from '@/lib/format';

const curveAbi = parseAbi(['function claimableProtocolFees() view returns (uint256)', 'function claimProtocolFees() returns (uint256)']);
const hookAbi = parseAbi(['function protocolFees() view returns (uint256)', 'function claimProtocolFees() returns (uint256)']);
const factoryAbi = parseAbi(['function isCurve(address curve) view returns (bool)', 'function treasury() view returns (address)']);
const erc20Abi = parseAbi(['function balanceOf(address account) view returns (uint256)']);

type Row = { address: `0x${string}`; label: string; kind: 'curve' | 'hook'; amount: bigint };

/**
 * INKING's share of the trading tax waits in each curve (Curve coins on the curve, plus the 2% crown fee) and in the
 * Uniswap hook (every coin with a pool). claimProtocolFees() is open to anyone and always pays the factory's
 * treasury, so any connected wallet can sweep it; nothing can send it elsewhere.
 */
export function ProtocolFees({ provider, account }: { provider: EIP1193Provider | null; account: `0x${string}` | null }) {
  const d = findDeployment('ink');
  const pub = useMemo(() => createPublicClient({ chain: ink, transport: http('/rpc-ink') }), []);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [treasury, setTreasury] = useState<`0x${string}` | null>(null);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const load = async () => {
    if (!d) return;
    setError('');
    const r = await fetch('/api/deploy?curves=ink', { cache: 'no-store' });
    const body = (await r.json()) as { curves?: { curve: `0x${string}`; symbol: string }[]; error?: string };
    if (!r.ok || !body.curves) throw new Error(body.error ?? 'Daftar koin tidak bisa dibaca dari indexer.');

    const hooks = hookStacks(d);
    const [t, ...hookFees] = await Promise.all([
      pub.readContract({ address: d.factory, abi: factoryAbi, functionName: 'treasury' }),
      ...hooks.map((h) => pub.readContract({ address: h.hook, abi: hookAbi, functionName: 'protocolFees' })),
    ]);
    setTreasury(t);
    setBalance(await pub.readContract({ address: d.quote, abi: erc20Abi, functionName: 'balanceOf', args: [t] }));

    // Every hook: the first one (crowned coins and the first Direct coins) and the Direct v2 one when it exists.
    const found: Row[] = hooks.flatMap((h, i) =>
      (hookFees[i] ?? 0n) > 0n
        ? [{ address: h.hook, label: i === 0 ? 'Uniswap hook v1 (koin crown + Direct lama)' : 'Uniswap hook v2 (Direct $3K/$5K/$10K)', kind: 'hook' as const, amount: hookFees[i]! }]
        : [],
    );
    // A few at a time, and only addresses the factory itself vouches for.
    for (let i = 0; i < body.curves.length; i += 8) {
      const part = await Promise.all(
        body.curves.slice(i, i + 8).map(async (c) => {
          const ok = await pub.readContract({ address: d.factory, abi: factoryAbi, functionName: 'isCurve', args: [c.curve] });
          if (!ok) return null;
          const amount = await pub.readContract({ address: c.curve, abi: curveAbi, functionName: 'claimableProtocolFees' });
          return amount > 0n ? ({ address: c.curve, label: `$${c.symbol}`, kind: 'curve', amount } as Row) : null;
        }),
      );
      for (const p of part) if (p) found.push(p);
    }
    found.sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0));
    setRows(found);
  };

  useEffect(() => {
    load().catch((e) => setError((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!d) return null;
  const total = rows?.reduce((s, r) => s + r.amount, 0n) ?? 0n;

  async function claim(list: Row[]) {
    if (!provider || !account || list.length === 0) return;
    setError('');
    setBusy(true);
    const wallet = createWalletClient({ chain: ink, transport: custom(provider), account });
    try {
      for (const [i, r] of list.entries()) {
        setMsg(`Setujui transaksi ${i + 1} dari ${list.length} di Rabby (${r.label})…`);
        const hash = await wallet.writeContract({
          address: r.address,
          abi: r.kind === 'hook' ? hookAbi : curveAbi,
          functionName: 'claimProtocolFees',
        });
        setMsg(`Menunggu blok (${r.label})…`);
        const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 300_000 });
        if (receipt.status !== 'success') throw new Error(`Transaksi untuk ${r.label} gagal di chain.`);
      }
      setMsg('Selesai. Fee INKING sudah masuk ke treasury.');
    } catch (e) {
      const m = (e as { shortMessage?: string; message?: string }).shortMessage ?? (e as Error).message;
      setError(/reject|denied|cancel/i.test(m) ? 'Dibatalkan di Rabby.' : m);
      setMsg('');
    } finally {
      setBusy(false);
      // A node behind the balancer can lag a block: read again after a moment.
      setTimeout(() => load().catch(() => {}), 3000);
    }
  }

  return (
    <section className="panel dp-sec">
      <h2>Fee INKING (bagian 1% + fee crown)</h2>
      <p className="dp-note">
        Bagian INKING ditahan di kontrak tiap koin dan di hook Uniswap sampai ditarik. Uangnya selalu masuk ke treasury factory, dompet mana pun yang
        menekan tombolnya. Satu tempat = satu transaksi.
      </p>
      <div className="dp-kv">
        <span>Treasury</span>
        <b className="num">{treasury ?? '…'}</b>
        <span>Saldo USDC treasury</span>
        <b className="num">{balance === null ? '…' : usd(balance, 4)}</b>
        <span>Siap ditarik</span>
        <b className="num">{rows === null ? '…' : usd(total, 4)}</b>
      </div>
      {rows && rows.length > 0 && (
        <ul className="dp-fees">
          {rows.map((r) => (
            <li key={r.address}>
              <span>
                {r.label}
                <small className="num">{r.address}</small>
              </span>
              <b className="num">{usd(r.amount, 4)}</b>
              <button type="button" className="btn soft" disabled={!account || busy} onClick={() => claim([r])}>
                Tarik
              </button>
            </li>
          ))}
        </ul>
      )}
      {rows && rows.length === 0 && <p className="dp-note">Belum ada fee yang bisa ditarik.</p>}
      <button type="button" className="btn primary" disabled={!account || busy || !rows || rows.length === 0} onClick={() => rows && claim(rows)}>
        {busy ? 'Berjalan…' : rows && rows.length > 1 ? `Tarik semua (${rows.length} transaksi)` : 'Tarik ke treasury'}
      </button>
      {!account && <p className="dp-note">Sambungkan Rabby (bagian 2) dulu.</p>}
      {(msg || error) && (
        <p className={error ? 'dp-msg bad' : 'dp-msg'} role={error ? 'alert' : 'status'}>
          {error || msg}
        </p>
      )}
    </section>
  );
}
