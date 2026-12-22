'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPublicClient, createWalletClient, custom, http, parseAbi, type EIP1193Provider } from 'viem';
import { ink } from 'viem/chains';
import { findDeployment } from '@krakink/shared';
import { curveFigures } from '@/components/CrownFacts';
import { mcap, usd } from '@/lib/format';

const factoryAbi = parseAbi([
  'function owner() view returns (address)',
  'function graduationThreshold() view returns (uint256)',
  'function setGraduationThreshold(uint256 threshold)',
]);

/**
 * Owner settings on Ink mainnet, signed in the owner's own wallet (Rabby). For now: the crown target of new Curve
 * launches (coins already launched keep theirs). The contract accepts 1,000 to 100,000,000 USDC.
 */
export function OwnerSettings({ provider, account }: { provider: EIP1193Provider | null; account: `0x${string}` | null }) {
  const d = findDeployment('ink');
  const pub = useMemo(() => createPublicClient({ chain: ink, transport: http('/rpc-ink') }), []);
  const [owner, setOwner] = useState<string | null>(null);
  const [target, setTarget] = useState<bigint | null>(null);
  const [input, setInput] = useState('10000');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const load = async () => {
    if (!d) return;
    const [o, t] = await Promise.all([
      pub.readContract({ address: d.factory, abi: factoryAbi, functionName: 'owner' }),
      pub.readContract({ address: d.factory, abi: factoryAbi, functionName: 'graduationThreshold' }),
    ]);
    setOwner(o);
    setTarget(t);
  };
  useEffect(() => {
    load().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!d) return null;
  const want = /^\d{4,9}$/.test(input) ? BigInt(input) * 1_000_000n : null;
  const inRange = want !== null && want >= 1_000n * 1_000_000n && want <= 100_000_000n * 1_000_000n;
  const isOwner = !!account && !!owner && account.toLowerCase() === owner.toLowerCase();
  const f = want && inRange ? curveFigures(want) : null;

  async function save() {
    if (!provider || !account || !want) return;
    setError('');
    setBusy(true);
    setMsg('Setujui transaksinya di Rabby…');
    try {
      const wallet = createWalletClient({ chain: ink, transport: custom(provider), account });
      const hash = await wallet.writeContract({ address: d!.factory, abi: factoryAbi, functionName: 'setGraduationThreshold', args: [want] });
      setMsg('Menunggu blok…');
      const r = await pub.waitForTransactionReceipt({ hash, timeout: 300_000 });
      if (r.status !== 'success') throw new Error('Transaksinya gagal di chain.');
      // A node behind the balancer can still answer the old value for a moment: read again until it shows.
      for (let i = 0; i < 20; i++) {
        const t = await pub.readContract({ address: d!.factory, abi: factoryAbi, functionName: 'graduationThreshold' });
        setTarget(t);
        if (t === want) break;
        await new Promise((res) => setTimeout(res, 3000));
      }
      setMsg(`Selesai. Target mahkota untuk launch baru sekarang ${usd(want, 0)}.`);
    } catch (e) {
      const m = (e as { shortMessage?: string; message?: string }).shortMessage ?? (e as Error).message;
      setError(/reject|denied|cancel/i.test(m) ? 'Dibatalkan di Rabby.' : m);
      setMsg('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel dp-sec">
      <h2>Pengaturan owner (Ink mainnet)</h2>
      <div className="dp-kv">
        <span>Factory</span>
        <b className="num">{d.factory}</b>
        <span>Owner</span>
        <b className="num">{owner ?? '…'}</b>
        <span>Target mahkota sekarang</span>
        <b className="num">{target === null ? '…' : usd(target, 0)}</b>
      </div>
      <label className="fld">
        <span>Target mahkota baru (USDC terkumpul di kurva)</span>
        <input value={input} inputMode="numeric" spellCheck={false} onChange={(e) => setInput(e.target.value.replace(/[^\d]/g, ''))} />
      </label>
      {f ? (
        <p className="dp-note">
          Koin Curve baru akan dibuka di market cap sekitar <b>{mcap(f.startPriceE18)}</b> dan dimahkotai (pindah ke Uniswap) di sekitar <b>{mcap(f.endPriceE18)}</b>.
          Koin yang sudah launch tidak berubah.
        </p>
      ) : (
        <p className="dp-warn">Isi angka bulat antara 1.000 dan 100.000.000.</p>
      )}
      <button type="button" className="btn primary" disabled={!isOwner || !inRange || busy || want === target} onClick={save}>
        {busy ? 'Berjalan…' : 'Ubah target mahkota'}
      </button>
      {!account && <p className="dp-note">Sambungkan Rabby (bagian 2) dengan alamat owner.</p>}
      {account && owner && !isOwner && <p className="dp-warn">Dompet yang tersambung bukan owner factory.</p>}
      {(msg || error) && (
        <p className={error ? 'dp-msg bad' : 'dp-msg'} role={error ? 'alert' : 'status'}>
          {error || msg}
        </p>
      )}
    </section>
  );
}
