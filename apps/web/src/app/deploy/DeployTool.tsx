'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPublicClient, createWalletClient, custom, formatEther, http, parseEther, type EIP1193Provider, type WalletClient } from 'viem';
import { ink } from 'viem/chains';
import { forkChain } from '@krakink/shared/fork';
import type { Plan } from '@/server/deploy';
import { OwnerSettings } from './OwnerSettings';
import { ProtocolFees } from './ProtocolFees';
import '../../styles/deploy.css';

type Network = 'ink' | 'fork';
type Wallet = { name: string; rdns: string; provider: EIP1193Provider };
type StepState = 'todo' | 'sign' | 'wait' | 'done' | 'fail';

/** anvil's public test account #9: the rehearsal deploys from it on the local fork (unlocked there, no wallet). */
const REHEARSAL_SENDER = '0xa0Ee7A142d267C1f36714E4a8F75612F20a79720' as const;
const MIN_ETH = 500_000_000_000_000n; // 0.0005 ETH: margin asked for before there is a simulation to go by
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const EXPLORER = 'https://explorer.inkonchain.com';

async function api<T>(init?: { method: 'POST'; body: unknown }, query = ''): Promise<T> {
  const r = await fetch(`/api/deploy${query}`, init ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(init.body) } : undefined);
  const j = (await r.json()) as T & { error?: string };
  if (!r.ok || j.error) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}

export function DeployTool() {
  const [network, setNetwork] = useState<Network>('ink');
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [account, setAccount] = useState<`0x${string}` | null>(null);
  const [chainOk, setChainOk] = useState(false);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [owner, setOwner] = useState('');
  const [treasury, setTreasury] = useState('');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [steps, setSteps] = useState<StepState[]>([]);
  const [hashes, setHashes] = useState<string[]>([]);
  const [busy, setBusy] = useState<'' | 'prepare' | 'deploy' | 'finish' | 'verify'>('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; saved: string; checks: string } | null>(null);
  const [verified, setVerified] = useState<{ ok: boolean; log: string } | null>(null);
  // What to deploy: the whole stack, or the second Direct stack ($3K / $5K / $10K) beside the deployment already there.
  const [kind, setKind] = useState<'full' | 'direct2'>('full');
  const [base, setBase] = useState<{ factory: string; direct2: boolean } | null>(null);

  const chain = network === 'ink' ? ink : forkChain;
  // Reads go through this site's own proxies: Ink mainnet reads via /rpc-ink, the fork via /rpc.
  const pub = useMemo(() => createPublicClient({ chain, transport: http(network === 'ink' ? '/rpc-ink' : '/rpc') }), [chain, network]);
  const sender = network === 'fork' ? REHEARSAL_SENDER : account;

  // Browser wallets announce themselves (EIP-6963); Rabby first.
  useEffect(() => {
    const found = new Map<string, Wallet>();
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ info: { name: string; rdns: string }; provider: EIP1193Provider }>).detail;
      found.set(d.info.rdns, { name: d.info.name, rdns: d.info.rdns, provider: d.provider });
      setWallets([...found.values()].sort((a, b) => Number(b.rdns === 'io.rabby') - Number(a.rdns === 'io.rabby')));
    };
    window.addEventListener('eip6963:announceProvider', on);
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    return () => window.removeEventListener('eip6963:announceProvider', on);
  }, []);

  // Reset when switching between mainnet and the rehearsal.
  useEffect(() => {
    setPlan(null);
    setSteps([]);
    setHashes([]);
    setResult(null);
    setVerified(null);
    setError('');
    setMsg('');
    setAgreed(false);
    if (network === 'fork') {
      setOwner(REHEARSAL_SENDER);
      setTreasury(REHEARSAL_SENDER);
    }
  }, [network]);

  // Balance of the sending wallet.
  useEffect(() => {
    if (!sender) return;
    let on = true;
    const load = () => pub.getBalance({ address: sender }).then((b) => on && setBalance(b)).catch(() => {});
    load();
    const id = setInterval(load, 10_000);
    return () => {
      on = false;
      clearInterval(id);
    };
  }, [pub, sender]);

  // The deployment already on this network: with one and no Direct v2 yet, adding Direct v2 is the default.
  useEffect(() => {
    api<{ base: { factory: string; direct2: boolean } | null }>(undefined, `?network=${network}`)
      .then(({ base: b }) => {
        setBase(b);
        setKind(b && !b.direct2 ? 'direct2' : 'full');
      })
      .catch(() => setBase(null));
  }, [network]);

  // A plan kept on this PC (after a reload): show it and mark the steps the chain already has.
  useEffect(() => {
    if (!sender) return;
    api<{ plan: Plan | null }>(undefined, `?network=${network}`)
      .then(async ({ plan: p }) => {
        if (!p || p.sender.toLowerCase() !== sender.toLowerCase()) return;
        const nonce = await pub.getTransactionCount({ address: p.sender, blockTag: 'latest' });
        const done = Math.max(0, Math.min(p.txs.length, nonce - p.startNonce));
        if (nonce < p.startNonce) return;
        setPlan(p);
        setKind(p.kind ?? 'full');
        setOwner(p.owner);
        setTreasury(p.treasury);
        setSteps(p.txs.map((_, i) => (i < done ? 'done' : 'todo')));
        setHashes(loadHashes(p));
        if (done > 0 && done < p.txs.length) setMsg(`${done} dari ${p.txs.length} langkah sudah ada di chain. Klik Lanjutkan deploy untuk sisanya.`);
      })
      .catch(() => {});
  }, [network, sender, pub]);

  const keyOf = (p: Plan) => `inking-deploy:${p.network}:${p.sender.toLowerCase()}:${p.startNonce}`;
  function loadHashes(p: Plan): string[] {
    try {
      return JSON.parse(localStorage.getItem(keyOf(p)) ?? '[]') as string[];
    } catch {
      return [];
    }
  }
  function saveHash(p: Plan, i: number, h: string) {
    const all = loadHashes(p);
    all[i] = h;
    try {
      localStorage.setItem(keyOf(p), JSON.stringify(all));
    } catch {}
    setHashes(all);
  }

  async function connect(w: Wallet) {
    setError('');
    try {
      const [a] = (await w.provider.request({ method: 'eth_requestAccounts' })) as `0x${string}`[];
      if (!a) throw new Error('Dompet tidak memberi alamat.');
      setWallet(w);
      setAccount(a);
      if (!owner) setOwner(a);
      if (!treasury) setTreasury(a);
      await toInk(w.provider);
      w.provider.on?.('accountsChanged', (accs: unknown) => {
        const next = (accs as `0x${string}`[])[0] ?? null;
        setAccount(next);
        setPlan(null);
        setSteps([]);
      });
      w.provider.on?.('chainChanged', (id: unknown) => setChainOk(parseInt(String(id), 16) === ink.id));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function toInk(provider: EIP1193Provider) {
    const hex = `0x${ink.id.toString(16)}` as const;
    try {
      await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] });
    } catch (e) {
      if ((e as { code?: number }).code !== 4902) throw e;
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [{ chainId: hex, chainName: 'Ink', nativeCurrency: ink.nativeCurrency, rpcUrls: ['https://rpc-gel.inkonchain.com'], blockExplorerUrls: [EXPLORER] }],
      });
    }
    const id = (await provider.request({ method: 'eth_chainId' })) as string;
    setChainOk(parseInt(id, 16) === ink.id);
  }

  async function doPrepare() {
    if (!sender) return;
    setError('');
    setResult(null);
    setVerified(null);
    setBusy('prepare');
    setMsg('Foundry sedang mensimulasikan deploy di chain asli (tanpa mengirim apa pun). Biasanya 1–3 menit.');
    try {
      const { plan: p } = await api<{ plan: Plan }>({ method: 'POST', body: { action: 'prepare', network, sender, owner, treasury, kind } });
      setPlan(p);
      setOwner(p.owner);
      setTreasury(p.treasury);
      setSteps(p.txs.map(() => 'todo'));
      setHashes([]);
      setMsg('Simulasi berhasil. Periksa daftar di bawah, lalu mulai deploy.');
    } catch (e) {
      setError((e as Error).message);
      setMsg('');
    } finally {
      setBusy('');
    }
  }

  /** Code at `address`, read again for up to a minute while the public RPC catches up with a just-mined block. */
  async function codeAt(address: `0x${string}`): Promise<boolean> {
    for (let tries = 0; tries < 20; tries++) {
      const code = await pub.getCode({ address }).catch(() => undefined);
      if (code && code !== '0x') return true;
      if (tries === 0) setMsg('Menunggu jaringan mencatat kontrak baru…');
      await new Promise((r) => setTimeout(r, 3000));
    }
    return false;
  }

  async function doDeploy() {
    if (!plan || !sender) return;
    setError('');
    setBusy('deploy');
    const send: WalletClient | null =
      network === 'fork'
        ? createWalletClient({ chain: forkChain, transport: http(forkChain.rpcUrls.default.http[0]), account: REHEARSAL_SENDER })
        : wallet
          ? createWalletClient({ chain: ink, transport: custom(wallet.provider), account: plan.sender })
          : null;
    if (!send) {
      setError('Sambungkan Rabby dulu.');
      setBusy('');
      return;
    }
    const state = [...steps];
    try {
      for (const [i, t] of plan.txs.entries()) {
        if (state[i] === 'done') continue;
        // Every address in the plan follows from the wallet's nonce: one transaction in between shifts them all.
        // The public RPC is several nodes behind a balancer: right after a receipt one of them can still answer the
        // old nonce, so a nonce below the plan is waited out (up to a minute) before it counts as a problem.
        let nonce = await pub.getTransactionCount({ address: plan.sender, blockTag: 'latest' });
        for (let tries = 0; nonce < t.nonce && tries < 20; tries++) {
          setMsg(`Menunggu jaringan mencatat langkah sebelumnya…`);
          await new Promise((r) => setTimeout(r, 3000));
          nonce = await pub.getTransactionCount({ address: plan.sender, blockTag: 'latest' });
        }
        if (nonce > t.nonce) {
          // Already sent earlier (e.g. before a reload). A contract step must have left its contract behind; the
          // wiring steps are checked as a whole at the end.
          if (t.kind !== 'CALL' && !(await codeAt(t.address))) {
            throw new Error(`Langkah ${i + 1} sudah terkirim tapi ${t.contractName} belum terlihat di ${t.address}. Tunggu sebentar lalu klik Lanjutkan deploy.`);
          }
          state[i] = 'done';
          setSteps([...state]);
          continue;
        }
        if (nonce !== t.nonce) {
          throw new Error(`Jaringan belum mencatat langkah sebelumnya (nonce ${nonce}, langkah ini butuh ${t.nonce}). Tunggu sebentar lalu klik Lanjutkan deploy.`);
        }
        if (network === 'ink') {
          const id = (await wallet!.provider.request({ method: 'eth_chainId' })) as string;
          if (parseInt(id, 16) !== ink.id) throw new Error('Rabby tidak di jaringan Ink. Pindahkan ke Ink lalu lanjutkan.');
        }
        state[i] = 'sign';
        setSteps([...state]);
        setMsg(network === 'ink' ? `Langkah ${i + 1}/${plan.txs.length}: setujui di Rabby — ${t.label}` : `Langkah ${i + 1}/${plan.txs.length}: ${t.label}`);
        const hash = await send.sendTransaction({
          account: send.account!,
          chain: send.chain,
          to: t.to ?? undefined,
          data: t.data,
          value: BigInt(t.value),
          gas: BigInt(t.gas),
          nonce: t.nonce,
        });
        saveHash(plan, i, hash);
        state[i] = 'wait';
        setSteps([...state]);
        const r = await pub.waitForTransactionReceipt({ hash, timeout: 300_000 });
        if (r.status !== 'success') throw new Error(`Langkah ${i + 1} gagal di chain (${t.label}).`);
        if (t.kind === 'CREATE' && r.contractAddress?.toLowerCase() !== t.address) {
          throw new Error(`${t.contractName} jadi di ${r.contractAddress}, bukan ${t.address} seperti rencana. Berhenti di sini.`);
        }
        if (t.kind === 'CREATE2' && !(await codeAt(t.address))) {
          throw new Error(`Hook belum terlihat di alamat rencana ${t.address}. Tunggu sebentar lalu klik Lanjutkan deploy.`);
        }
        state[i] = 'done';
        setSteps([...state]);
      }
    } catch (e) {
      const at = state.findIndex((s) => s === 'sign' || s === 'wait');
      if (at >= 0) state[at] = 'fail';
      setSteps([...state]);
      const m = (e as { shortMessage?: string; message?: string }).shortMessage ?? (e as Error).message;
      setError(/reject|denied|cancel/i.test(m) ? 'Dibatalkan di Rabby. Klik Lanjutkan deploy untuk mencoba lagi.' : m);
      setMsg('');
      setBusy('');
      return;
    }
    await doFinish();
  }

  /** Every step is on the chain: check the contracts against the plan, save the addresses, run the wiring checks. */
  async function doFinish() {
    setError('');
    setBusy('finish');
    setMsg('Semua langkah ada di chain. Mengecek sambungan kontrak…');
    try {
      const res = await api<{ ok: boolean; saved: string; checks: string }>({ method: 'POST', body: { action: 'finish', network } });
      setResult(res);
      setMsg(res.ok ? 'Deploy selesai dan semua pemeriksaan lolos.' : 'Deploy selesai, tapi ada pemeriksaan yang tidak lolos. Lihat hasilnya di bawah.');
    } catch (e) {
      setError((e as Error).message);
      setMsg('');
    } finally {
      setBusy('');
    }
  }

  async function doVerify() {
    setError('');
    setBusy('verify');
    setMsg('Mengirim kode sumber ke explorer Ink, satu kontrak per satu. Bisa beberapa menit.');
    try {
      const v = await api<{ ok: boolean; log: string }>({ method: 'POST', body: { action: 'verify' } });
      setVerified(v);
      setMsg(v.ok ? 'Semua kontrak terverifikasi di explorer.' : 'Ada kontrak yang belum terverifikasi; bisa dicoba lagi.');
    } catch (e) {
      setError((e as Error).message);
      setMsg('');
    } finally {
      setBusy('');
    }
  }

  const done = steps.filter((s) => s === 'done').length;
  const started = done > 0;
  const allDone = plan !== null && done === plan.txs.length;
  // Direct v2 keeps the factory's owner and treasury: nothing to type.
  const addrOk = kind === 'direct2' || (ADDR.test(owner) && ADDR.test(treasury));
  // After the simulation the margin follows its estimate (3x the cost Foundry worked out at today's fees).
  const estimateWei = plan?.estimate ? (() => {
    try {
      return parseEther(plan.estimate.replace(/\s*ETH$/, ''));
    } catch {
      return null;
    }
  })() : null;
  const needEth = estimateWei ? estimateWei * 3n : MIN_ETH;
  const enoughEth = balance !== null && balance >= needEth;
  const ready = !!sender && (network === 'fork' || chainOk) && addrOk;
  const canDeploy = ready && plan !== null && !allDone && (started || agreed) && (network === 'fork' || enoughEth);
  // Why the deploy button is off, in words, so it never looks broken.
  const blocked = !sender
    ? 'Sambungkan Rabby dulu (bagian 2).'
    : network === 'ink' && !chainOk
      ? 'Rabby tidak di jaringan Ink. Klik "Pindah ke Ink" di bagian 2.'
      : !addrOk
        ? 'Alamat owner atau treasury belum benar (bagian 3).'
        : network === 'ink' && balance === null
          ? 'Sedang membaca saldo…'
          : network === 'ink' && !enoughEth
            ? `Saldo ETH di Ink ${formatEther(balance ?? 0n)} ETH; butuh minimal ${formatEther(needEth)} ETH (3x perkiraan biaya). Kalau baru bridge, tunggu sebentar.`
            : !started && !agreed
              ? 'Centang persetujuan di atas dulu.'
              : '';

  return (
    <div className="page wrap dp">
      <div className="page-head">
        <div>
          <span className="eyebrow">Deploy</span>
          <h1>Deploy INKING ke Ink mainnet</h1>
          <p>
            Halaman ini hanya ada di komputer ini (localhost) dan tidak ikut ke server. Transaksinya dikirim dari dompet abang sendiri: setiap langkah abang
            setujui di Rabby, dan kunci dompet tidak pernah keluar dari Rabby.
          </p>
        </div>
      </div>

      <section className="panel dp-sec">
        <h2>1. Jaringan</h2>
        <div className="dp-choice" role="radiogroup" aria-label="Jaringan">
          <button type="button" role="radio" aria-checked={network === 'ink'} className={network === 'ink' ? 'on' : ''} disabled={!!busy} onClick={() => setNetwork('ink')}>
            <b>Ink mainnet</b>
            <small>Deploy sungguhan, pakai Rabby.</small>
          </button>
          <button type="button" role="radio" aria-checked={network === 'fork'} className={network === 'fork' ? 'on' : ''} disabled={!!busy} onClick={() => setNetwork('fork')}>
            <b>Latihan di fork lokal</b>
            <small>Langkah yang sama di salinan Ink di komputer ini, tanpa Rabby dan tanpa biaya.</small>
          </button>
        </div>
      </section>

      <section className="panel dp-sec">
        <h2>2. Dompet</h2>
        {network === 'fork' ? (
          <p>
            Akun uji anvil <span className="num">{short(REHEARSAL_SENDER)}</span> (dana uji di fork). Saldo:{' '}
            <span className="num">{balance === null ? '…' : `${Number(formatEther(balance)).toFixed(4)} ETH`}</span>
          </p>
        ) : account ? (
          <div className="dp-kv">
            <span>Tersambung</span>
            <b className="num">
              {account} ({wallet?.name})
            </b>
            <span>Jaringan</span>
            <b>{chainOk ? 'Ink mainnet' : 'Bukan Ink'}</b>
            <span>Saldo</span>
            <b className="num">{balance === null ? '…' : `${Number(formatEther(balance)).toFixed(6)} ETH`}</b>
            {!chainOk && wallet && (
              <button type="button" className="btn sm" onClick={() => toInk(wallet.provider).catch((e) => setError((e as Error).message))}>
                Pindah ke Ink
              </button>
            )}
            {balance !== null && !enoughEth && (
              <p className="dp-warn">
                Isi minimal {formatEther(needEth)} ETH di jaringan Ink ke alamat ini{plan ? ' (3x perkiraan biaya dari simulasi)' : '; setelah simulasi batasnya mengikuti perkiraan biaya'}.
              </p>
            )}
          </div>
        ) : wallets.length > 0 ? (
          <div className="dp-wallets">
            {wallets.map((w) => (
              <button key={w.rdns} type="button" className="btn" onClick={() => connect(w)}>
                Sambungkan {w.name}
              </button>
            ))}
          </div>
        ) : (
          <p>Rabby tidak terdeteksi di browser ini. Buka halaman ini di Chrome yang ada ekstensi Rabby-nya: http://localhost:5000/deploy</p>
        )}
      </section>

      <section className="panel dp-sec">
        <h2>3. Yang di-deploy</h2>
        <div className="dp-choice" role="radiogroup" aria-label="Yang di-deploy">
          <button
            type="button"
            role="radio"
            aria-checked={kind === 'direct2'}
            className={kind === 'direct2' ? 'on' : ''}
            disabled={!!busy || !!plan || !base || base.direct2}
            onClick={() => setKind('direct2')}
          >
            <b>Tambah Direct v2 ($3K / $5K / $10K)</b>
            <small>
              {!base
                ? 'Belum ada deployment di jaringan ini.'
                : base.direct2
                  ? 'Sudah terpasang.'
                  : '3 kontrak baru (launcher, hook, staking) di samping yang lama. Koin lama, Curve, factory dan treasury tidak berubah.'}
            </small>
          </button>
          <button type="button" role="radio" aria-checked={kind === 'full'} className={kind === 'full' ? 'on' : ''} disabled={!!busy || !!plan} onClick={() => setKind('full')}>
            <b>Deploy lengkap (semua kontrak baru)</b>
            <small>Hanya untuk jaringan yang belum punya INKING.</small>
          </button>
        </div>
      </section>

      {kind === 'direct2' ? (
        <section className="panel dp-sec">
          <h2>Pemilik dan treasury</h2>
          <p className="dp-note">
            Direct v2 memakai factory yang sudah ada (<span className="num">{base?.factory}</span>), jadi owner dan treasury tetap sama. Fee INKING dari koin
            Direct v2 masuk ke treasury yang sama.
          </p>
        </section>
      ) : (
      <section className="panel dp-sec">
        <h2>Pemilik dan treasury</h2>
        <label className="fld">
          <span>Owner (admin factory)</span>
          <input value={owner} disabled={!!plan && started} spellCheck={false} placeholder="0x…" onChange={(e) => setOwner(e.target.value.trim())} />
        </label>
        <p className="dp-note">Bisa mengubah biaya dan treasury untuk launch berikutnya. Tidak bisa mengambil dana koin yang sudah ada. Nanti bisa dipindah ke Safe.</p>
        <label className="fld">
          <span>Treasury (penerima fee INKING)</span>
          <input value={treasury} disabled={!!plan && started} spellCheck={false} placeholder="0x…" onChange={(e) => setTreasury(e.target.value.trim())} />
        </label>
        <p className="dp-note">Menerima 1% dari setiap transaksi dan 2% saat koin dimahkotai.</p>
        {!addrOk && (owner || treasury) && <p className="dp-warn">Alamat harus 0x diikuti 40 karakter.</p>}
      </section>
      )}

      <section className="panel dp-sec">
        <h2>4. Simulasi</h2>
        <p>Foundry menjalankan seluruh deploy di chain asli tanpa mengirim apa pun, lalu menyusun daftar transaksi yang persis sama untuk dompet ini.</p>
        {/* Once mainnet steps are on the chain, a new plan would deploy a second set: only the rehearsal may start over. */}
        <button type="button" className="btn" disabled={!ready || !!busy || (started && !(allDone && network === 'fork'))} onClick={doPrepare}>
          {busy === 'prepare' ? 'Menyimulasikan…' : plan ? 'Siapkan ulang' : 'Siapkan (simulasi)'}
        </button>
        {plan && (
          <>
            <p className="dp-note">
              Perkiraan biaya: <b>{plan.estimate || '—'}</b>. Mulai dari nonce {plan.startNonce}. Dompet ini jangan dipakai untuk transaksi lain sampai selesai.
            </p>
            <ol className="dp-steps">
              {plan.txs.map((t, i) => (
                <li key={i} data-state={steps[i]}>
                  <span className="dp-dot" aria-hidden="true" />
                  <div>
                    <b>{t.label}</b>
                    <small className="num">
                      {t.kind === 'CALL' ? `ke ${short(t.address)}` : `alamat ${t.address}`}
                      {hashes[i] && network === 'ink' && (
                        <>
                          {' · '}
                          <a href={`${EXPLORER}/tx/${hashes[i]}`} target="_blank" rel="noopener noreferrer">
                            tx
                          </a>
                        </>
                      )}
                    </small>
                  </div>
                  <span className="dp-state">{{ todo: '', sign: network === 'ink' ? 'Setujui di Rabby' : 'Mengirim', wait: 'Menunggu blok', done: 'Selesai', fail: 'Gagal' }[steps[i] ?? 'todo']}</span>
                </li>
              ))}
            </ol>
          </>
        )}
      </section>

      {plan && (
        <section className="panel dp-sec">
          <h2>5. Deploy</h2>
          {!started && (
            <label className="dp-agree">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
              <span>
                {kind === 'direct2' ? (
                  <>Saya mau menambah Direct v2 ($3K / $5K / $10K). Owner dan treasury tetap <b className="num">{owner}</b>. </>
                ) : (
                  <>
                    Saya sudah cek: owner <b className="num">{owner}</b> dan treasury <b className="num">{treasury}</b>.{' '}
                  </>
                )}
                Ada {plan.txs.length} transaksi untuk disetujui
                {network === 'ink' ? ' di Rabby' : ''}.
              </span>
            </label>
          )}
          {allDone && !result && (
            <button type="button" className="btn primary" disabled={!!busy} onClick={doFinish}>
              {busy === 'finish' ? 'Mengecek…' : 'Cek hasil dan simpan alamat'}
            </button>
          )}
          <button type="button" className="btn primary" hidden={allDone} disabled={!canDeploy || !!busy} onClick={doDeploy}>
            {busy === 'deploy' ? `Berjalan… (${done}/${plan.txs.length})` : started ? 'Lanjutkan deploy' : network === 'ink' ? 'Mulai deploy ke mainnet' : 'Mulai latihan deploy'}
          </button>
          {!canDeploy && !busy && !allDone && blocked && <p className="dp-warn">{blocked}</p>}
        </section>
      )}

      {(msg || error) && (
        <p className={error ? 'dp-msg bad' : 'dp-msg'} role={error ? 'alert' : 'status'}>
          {error || msg}
        </p>
      )}

      {network === 'ink' && account && <OwnerSettings provider={wallet?.provider ?? null} account={account} />}
      {network === 'ink' && account && <ProtocolFees provider={wallet?.provider ?? null} account={account} />}

      {result && (
        <section className="panel dp-sec">
          <h2>6. Hasil pemeriksaan</h2>
          <p className={result.ok ? 'dp-ok' : 'dp-warn'}>{result.ok ? 'ALL CHECKS PASSED' : 'Ada pemeriksaan yang gagal'}</p>
          <p className="dp-note">
            Alamat tersimpan di <span className="num">{result.saved}</span>.
          </p>
          <pre className="dp-pre">{result.checks}</pre>
          {!result.ok && (
            <button type="button" className="btn" disabled={!!busy} onClick={doFinish}>
              {busy === 'finish' ? 'Mengecek…' : 'Cek ulang'}
            </button>
          )}
          {network === 'ink' && result.ok && (
            <>
              <h2>7. Verifikasi kode di explorer</h2>
              <p>Mengirim kode sumber kontrak ke explorer Ink supaya siapa pun bisa membacanya. Kode ini memang publik setelah dicek.</p>
              <button type="button" className="btn" disabled={!!busy} onClick={doVerify}>
                {busy === 'verify' ? 'Memverifikasi…' : 'Verifikasi di explorer Ink'}
              </button>
              {verified && <pre className="dp-pre">{verified.log}</pre>}
            </>
          )}
        </section>
      )}
    </div>
  );
}
