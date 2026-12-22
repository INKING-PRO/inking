'use client';

import Link from 'next/link';
import { InkBg } from '@/components/brand/InkBg';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { erc20Abi, formatEther, parseEventLogs, type Abi } from 'viem';
import { useAccount, useBalance, useReadContract, useReadContracts } from 'wagmi';
import { krakDirectLauncherAbi, krakFactoryAbi } from '@krakink/shared';
import { CrownMark } from '@/components/brand/Crown';
import { CoinArt } from '@/components/CoinArt';
import { CrownFact } from '@/components/CrownFacts';
import { BrandLogo } from '@/components/Logos';
import { Icon } from '@/components/Icons';
import { cleanAmount, parseAmount } from '@/lib/amount';
import { previewBuy, priceAt, principalAt, virtualQuoteFor } from '@/lib/curve';
import { ethSwapStep, useEthQuote } from '@/lib/ethPay';
import { mcap, mcapUnits, price, tokens, usd, usdShort } from '@/lib/format';
import { deployment, GRADUATION_QUOTE, LIVE, MAX_DEV_BUY_TOKENS, TOTAL_SUPPLY } from '@/lib/net';
import { uploadMeta } from '@/lib/meta';
import { useTxRunner } from '@/lib/tx';
import { statusKind, TxNote, type PayWith } from '@/components/trade/TradeForm';

const DRAFT = 'inking.launch-draft';
const VOLUMES = [10_000, 100_000, 1_000_000] as const;
const FIRST_BUYS = ['0', '50', '100', '250', '500'] as const;
const FIRST_BUYS_ETH = ['0', '0.01', '0.05', '0.1', '0.25'] as const;
const MAX_IMAGE = 2 * 1024 * 1024;
/** Direct launch starting market caps (KrakDirectLauncher tiers 0, 1, 2), in USDC. */
const TIERS = [10_000, 15_000, 25_000] as const;
type Mode = 'CURVE' | 'DIRECT';
/** KrakFactory.MAX_NAME_BYTES / MAX_SYMBOL_BYTES: the contract counts UTF-8 bytes, not characters. */
const MAX_NAME_BYTES = 32;
const MAX_SYMBOL_BYTES = 12;
const bytesOf = (s: string) => new TextEncoder().encode(s).length;

/** A tier's market cap in USDC units. */
const tierUnits = (i: number) => BigInt(TIERS[i] ?? TIERS[1]) * 10n ** 6n;
/** The 3% fee comes off a buy first, rounded up like the contracts. */
const afterFee = (gross: bigint) => gross - (gross * 300n + 9_999n) / 10_000n;

/** Tokens a first buy of `gross` USDC gets in a Direct pool that opens at market cap `m` (USDC units): x*y=k. */
function directBuy(gross: bigint, m: bigint): bigint {
  const net = afterFee(gross);
  return (TOTAL_SUPPLY * net) / (m + net);
}

/** Market cap (USDC units) of a Direct pool that opened at `m`, right after a first buy of `gross`: (m + net)² / m. */
function directMcapAfter(gross: bigint, m: bigint): bigint {
  const net = afterFee(gross);
  return ((m + net) * (m + net)) / m;
}

/**
 * Uniswap prices move in fixed steps, so a Direct pool can open up to ~2% under its tier, which gives a first buy
 * more coins. The 5% check uses that worst case, so a buy that passes here cannot revert with DevBuyTooLarge.
 */
const lowestOpen = (m: bigint) => (m * 98n) / 100n;

/** "1,234.56 USDC" */
const usdcText = (v: bigint) => `${usd(v).slice(1)} USDC`;
/** "0.0123 ETH" */
const ethText = (wei: bigint) => `${Number(formatEther(wei)).toLocaleString('en-US', { maximumFractionDigits: 6 })} ETH`;

type Draft = { name: string; symbol: string; about: string; website: string; x: string; telegram: string; first: string };
const EMPTY: Draft = { name: '', symbol: '', about: '', website: '', x: '', telegram: '', first: '' };

function Section({ n, title, text, children }: { n: string; title: string; text?: string; children: React.ReactNode }) {
  return (
    <section className="l-sec">
      <div className="l-sec-head">
        <span className="l-n num">{n}</span>
        <div>
          <h2>{title}</h2>
          {text && <p>{text}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

/** Used / allowed. Name and ticker pass `used` in bytes, as the contract counts them. */
function Counter({ used, max }: { used: number; max: number }) {
  return (
    <small className="num muted">
      {used}/{max}
    </small>
  );
}

export default function LaunchPage() {
  const router = useRouter();
  const { address: me } = useAccount();
  const { run, status, busy, setStatus, kind, url } = useTxRunner();
  const [d, setD] = useState<Draft>(EMPTY);
  const [image, setImage] = useState<string | undefined>();
  const [imageFile, setImageFile] = useState<File | undefined>();
  const [imageNote, setImageNote] = useState('');
  const [socials, setSocials] = useState(false);
  const [volume, setVolume] = useState<number>(100_000);
  const [review, setReview] = useState(false);
  const [drag, setDrag] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const loaded = useRef(false);
  const modal = useRef<HTMLDivElement>(null);
  const reviewBtn = useRef<HTMLButtonElement>(null);
  const busyNow = useRef(false);
  useEffect(() => {
    busyNow.current = busy;
  }, [busy]);

  // The Review dialog: focus moves in, Tab stays in, Escape closes (not while a transaction runs), focus returns.
  useEffect(() => {
    if (!review) return;
    const box = modal.current;
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : reviewBtn.current;
    const focusables = () =>
      Array.from(box?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? []);
    box?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!busyNow.current) {
          e.preventDefault();
          setReview(false);
        }
        return;
      }
      if (e.key !== 'Tab') return;
      const list = focusables();
      const first = list[0];
      const last = list.at(-1);
      const at = document.activeElement;
      if (!first || !last) {
        e.preventDefault();
        return;
      }
      if (e.shiftKey && (at === first || at === box || !box?.contains(at))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (at === last || !box?.contains(at))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      back?.focus();
    };
  }, [review]);

  // The draft lives in this browser only, so a reload does not lose the form.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(DRAFT);
      if (saved) setD({ ...EMPTY, ...(JSON.parse(saved) as Partial<Draft>) });
    } catch {}
    loaded.current = true;
  }, []);
  useEffect(() => {
    if (!loaded.current) return;
    try {
      localStorage.setItem(DRAFT, JSON.stringify(d));
    } catch {}
  }, [d]);

  const set = (k: keyof Draft) => (v: string) => setD((old) => ({ ...old, [k]: v }));
  const [mode, setMode] = useState<Mode>('CURVE');
  const [tier, setTier] = useState(1);
  const direct = mode === 'DIRECT';
  const directReady = !LIVE || !!deployment.directLauncher;
  const [firstPay, setFirstPay] = useState<PayWith>('USDC');
  const payEth = firstPay === 'ETH';
  const firstWei = payEth ? parseAmount(d.first, 18) : 0n;
  const ethQuote = useEthQuote(firstWei);
  // With ETH the first buy is the least USDC the ETH -> USDC swap can return.
  const dev = payEth ? (ethQuote.min ?? 0n) : parseAmount(d.first, 6);
  const tierM = tierUnits(tier);
  // The factory's live settings. The Direct launcher charges the same launchFee, pulled before the first buy.
  const { data: cfg } = useReadContracts({
    contracts: [
      { address: deployment.factory, abi: krakFactoryAbi as Abi, functionName: 'launchFee' },
      { address: deployment.factory, abi: krakFactoryAbi as Abi, functionName: 'minTrade' },
      { address: deployment.factory, abi: krakFactoryAbi as Abi, functionName: 'graduationThreshold' },
    ],
    query: { enabled: LIVE, refetchInterval: 30_000 },
  });
  const bigOf = (v: unknown) => (typeof v === 'bigint' ? v : undefined);
  const fee = LIVE ? bigOf(cfg?.[0]?.result) : 0n;
  const minTrade = LIVE ? bigOf(cfg?.[1]?.result) : undefined;
  const goal = (LIVE ? bigOf(cfg?.[2]?.result) : undefined) ?? GRADUATION_QUOTE;
  // The curve of a new launch follows the factory's current crown target (the owner can change it).
  const vq = virtualQuoteFor(goal);
  // Shown: what the first buy gets at the tier price. Checked against 5%: the worst case (Direct opens 2% lower).
  const devTokens = dev > 0n ? (direct ? directBuy(dev, tierM) : previewBuy(0n, dev, vq)[0]) : 0n;
  const capTokens = dev > 0n && direct ? directBuy(dev, lowestOpen(tierM)) : devTokens;
  const overCap = capTokens > MAX_DEV_BUY_TOKENS;
  const capShare = Number((capTokens * 10_000n) / MAX_DEV_BUY_TOKENS) / 10_000;
  const named = d.name.trim().length > 0 && d.symbol.length > 0;
  // priceE18 at launch: the curve's first price, or the Direct tier's market cap over 1B coins.
  const start = direct ? tierM * 1_000n : priceAt(0n, vq);
  const symbol = d.symbol || 'TICKER';
  const preview = { address: `${d.name}:${d.symbol}`, symbol: d.symbol || '?', image };

  // Launch fee and first buy are paid in USDC, approved together to the contract that launches.
  const pay = (fee ?? 0n) + dev;

  // Wallet balances, checked before Review opens.
  const { data: usdcBal } = useReadContract({
    address: deployment.quote,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: me ? [me] : undefined,
    query: { enabled: LIVE && !!me, refetchInterval: 10_000 },
  });
  const { data: ethBal } = useBalance({ address: me, query: { enabled: LIVE && !!me && payEth, refetchInterval: 10_000 } });
  // With ETH the swap brings the first buy's USDC; the launch fee still comes from the wallet's USDC.
  const usdcNeed = payEth ? (fee ?? 0n) : pay;

  // Preview card: market cap right after the first buy, and (Curve only) how far that is toward the crown.
  const previewMcap = direct ? (dev > 0n ? directMcapAfter(dev, tierM) : tierM) : mcapUnits(devTokens > 0n ? priceAt(devTokens, vq) : start);
  const previewPart = direct || devTokens === 0n ? 0 : Math.min(1, Number(principalAt(devTokens, vq)) / Number(goal));

  function pick(f: File | undefined) {
    if (!f) return;
    if (!/^image\/(png|jpeg|webp|gif)$/.test(f.type)) return setImageNote('Use a PNG, JPG, WebP or GIF image.');
    if (f.size > MAX_IMAGE) return setImageNote('That image is over 2 MB.');
    setImageNote('');
    setImageFile(f);
    const r = new FileReader();
    r.onload = () => setImage(String(r.result));
    r.readAsDataURL(f);
  }

  async function launch() {
    // Picture, description and links go to our metadata server first; the chain stores its URL.
    let metadataURI: string;
    try {
      setStatus('Saving the picture and description…');
      metadataURI = await uploadMeta({ name: d.name.trim(), symbol: d.symbol, description: d.about.trim(), website: d.website, x: d.x, telegram: d.telegram, image: imageFile });
    } catch (e) {
      setStatus(`Could not save the coin details: ${(e as Error).message}`, true);
      return;
    }
    const params = { name: d.name.trim(), symbol: d.symbol, metadataURI, initialBuyAmount: dev };
    // The contract that launches also pulls the USDC (launch fee, then the first buy), so it is the spender.
    const target = direct ? deployment.directLauncher! : deployment.factory;
    const steps: Parameters<typeof run>[0] = [];
    if (payEth && dev > 0n) steps.push(ethSwapStep(firstWei, dev));
    if (pay > 0n) steps.push({ label: 'Approve USDC', address: deployment.quote, abi: erc20Abi as Abi, functionName: 'approve', args: [target, pay] });
    steps.push(
      direct
        ? { label: 'Launch into Uniswap v4', address: target, abi: krakDirectLauncherAbi as Abi, functionName: 'launchDirect', args: [params, tier] }
        : { label: 'Launch', address: target, abi: krakFactoryAbi as Abi, functionName: 'launchToken', args: [params] },
    );
    const receipts = await run(steps);
    const last = receipts?.at(-1);
    // run() gives null on any failure (rejected, reverted): the draft stays, so nothing has to be typed again.
    if (!last) return;
    const token = direct
      ? parseEventLogs({ abi: krakDirectLauncherAbi, eventName: 'DirectLaunched', logs: last.logs })[0]?.args.token
      : parseEventLogs({ abi: krakFactoryAbi, eventName: 'TokenLaunched', logs: last.logs })[0]?.args.token;
    if (!token) {
      setStatus('Sent, but the new coin was not found in the receipt. Check your wallet before launching again.', true);
      return;
    }
    try {
      localStorage.removeItem(DRAFT);
    } catch {}
    router.push(`/token/${token}?new=1`);
  }

  // Everything that would make the launch fail, checked before Review opens.
  const nameBytes = bytesOf(d.name.trim());
  const blocker = !named
    ? 'Give the coin a name and a ticker.'
    : nameBytes > MAX_NAME_BYTES
      ? `The name is too long: ${MAX_NAME_BYTES} bytes at most, and some letters and emoji count as 2 to 4.`
      : bytesOf(d.symbol) > MAX_SYMBOL_BYTES
        ? `The ticker is too long: ${MAX_SYMBOL_BYTES} characters at most.`
        : payEth && firstWei > 0n && ethQuote.min === undefined
          ? ethQuote.failed
            ? 'No ETH quote right now. Try again or pay in USDC.'
            : 'Getting the ETH price…'
          : overCap
            ? direct
              ? 'Your first buy could pass 5% of the supply: a Direct pool can open up to 2% cheaper. Buy a little less.'
              : 'Your first buy is over the 5% limit.'
            : !direct && minTrade !== undefined && dev > 0n && dev < minTrade
              ? `The first buy must be at least ${usd(minTrade)}.`
              : LIVE && !me
                ? 'Connect a wallet with the Connect wallet button at the top.'
                : LIVE && fee === undefined
                  ? 'Reading the launch fee…'
                  : LIVE && usdcBal !== undefined && usdcBal < usdcNeed
                    ? `Not enough USDC: this launch needs ${usdcText(usdcNeed)} and your wallet has ${usdcText(usdcBal)}.`
                    : LIVE && payEth && ethBal !== undefined && ethBal.value < firstWei
                      ? `Not enough ETH: the first buy needs ${ethText(firstWei)} and your wallet has ${ethText(ethBal.value)}.`
                      : '';
  const feeNote = fee === undefined || fee === 0n ? 'Launching is free. You only pay the network fee.' : `Launch fee ${usd(fee)}, paid in USDC, plus the network fee.`;

  // What the wallet will be asked to sign, in order.
  const signSteps = [
    ...(payEth && dev > 0n ? [`Swap ${d.first} ETH to USDC on Uniswap`] : []),
    ...(pay > 0n ? [`Approve ${usdcText(pay)}${fee ? ' (launch fee and first buy)' : ''}`] : []),
    direct ? 'Sign the launch into Uniswap v4' : 'Sign the launch',
  ];

  return (
    <div className="page wrap launch-page">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <CrownMark />
            Launch on Ink
          </span>
          <h1>Launch a coin</h1>
          <p>One signature creates the coin and opens its market. You earn 1.5% of every buy and sell, in USDC, from the first trade.</p>
        </div>
        <div className="draft-note">
          <span className="muted">Draft saved in this browser (not the picture)</span>
          <button
            type="button"
            className="btn sm"
            onClick={() => {
              setD(EMPTY);
              setImage(undefined);
              setImageFile(undefined);
            }}
          >
            Clear
          </button>
        </div>
      </div>

      <div className="launch">
        <div className="l-form">
          <Section n="01" title="How it starts" text="Both pay you 1.5% of every trade in USDC. Pick how the market opens.">
            <div className="modes" role="radiogroup" aria-label="Launch type">
              <button type="button" role="radio" aria-checked={!direct} className={`mode ${!direct ? 'on' : ''}`} onClick={() => setMode('CURVE')}>
                <span className="mode-ico">
                  <CrownMark />
                </span>
                <strong>Curve</strong>
                <span>
                  Trades on the INKING curve first. At <CrownFact what="target" /> raised it is crowned and moves to Uniswap v4. The reserve earns interest in Tydro
                  meanwhile.
                </span>
                <small>
                  Opens at about <CrownFact what="startMcap" /> market cap
                </small>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={direct}
                className={`mode ${direct ? 'on' : ''}`}
                disabled={!directReady}
                onClick={() => setMode('DIRECT')}
              >
                <span className="mode-ico direct">
                  <Icon name="bolt" size={18} />
                </span>
                <strong>Direct</strong>
                <span>Goes straight into a Uniswap v4 pool, locked for good. Trades everywhere from the first block, and staking is open from day one.</span>
                <small>{directReady ? 'You pick the opening market cap' : 'Not available on this deployment'}</small>
              </button>
            </div>
            {direct && (
              <div className="tier">
                <span>Opening market cap</span>
                <div className="seg" role="group" aria-label="Opening market cap">
                  {TIERS.map((t, i) => (
                    <button key={t} type="button" aria-pressed={tier === i} onClick={() => setTier(i)}>
                      ${t / 1000}K{i === 1 ? ' · default' : ''}
                    </button>
                  ))}
                </div>
                <p className="fld-note">
                  Lower opens cheaper and moves faster; higher is calmer and harder for snipers. A $1,000 buy right after launch gets about{' '}
                  {(Number(directBuy(1_000n * 10n ** 6n, tierM) / 10n ** 18n) / 1e7).toFixed(1)}% of the supply at ${TIERS[tier]! / 1000}K.
                </p>
              </div>
            )}
          </Section>

          <Section n="02" title="Coin details" text="Name, ticker and picture cannot change after launch.">
            <div className="l-details">
              <div
                className={`drop ${drag ? 'on' : ''} ${image ? 'has' : ''}`}
                role="button"
                tabIndex={0}
                aria-label="Choose a picture for the coin"
                onClick={() => file.current?.click()}
                onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && file.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDrag(true);
                }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDrag(false);
                  pick(e.dataTransfer.files[0]);
                }}
              >
                {image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={image} alt="" />
                ) : (
                  <>
                    <span className="drop-ico">
                      <Icon name="upload" size={20} />
                    </span>
                    <strong>Upload a picture</strong>
                    <small>PNG, JPG, WebP or GIF · up to 2 MB · square works best</small>
                  </>
                )}
                <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => pick(e.target.files?.[0])} />
              </div>
              <div className="l-fields">
                <div className="fld-row">
                  <label className="fld">
                    <span>
                      Name <Counter used={nameBytes} max={MAX_NAME_BYTES} />
                    </span>
                    <input value={d.name} maxLength={32} autoComplete="off" placeholder="Royal Ink" onChange={(e) => set('name')(e.target.value)} />
                  </label>
                  <label className="fld">
                    <span>
                      Ticker <Counter used={bytesOf(d.symbol)} max={MAX_SYMBOL_BYTES} />
                    </span>
                    <input
                      value={d.symbol}
                      maxLength={12}
                      autoComplete="off"
                      autoCapitalize="characters"
                      placeholder="RINK"
                      onChange={(e) => set('symbol')(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                    />
                  </label>
                </div>
                <label className="fld">
                  <span>
                    Description <Counter used={d.about.length} max={500} />
                  </span>
                  <textarea value={d.about} maxLength={500} rows={3} placeholder="What is the coin about?" onChange={(e) => set('about')(e.target.value)} />
                </label>
              </div>
            </div>
            {imageNote && <p className="fld-note bad">{imageNote}</p>}

            <div className="socials">
              <button type="button" className="socials-toggle" aria-expanded={socials} onClick={() => setSocials((v) => !v)}>
                <Icon name="globe" size={16} />
                Website and socials
                <span className="muted">optional</span>
                <Icon name={socials ? 'close' : 'plus'} size={15} />
              </button>
              {socials && (
                <div className="socials-body">
                  {(
                    [
                      ['website', 'Website', 'globe', 'https://'],
                      ['x', 'X', 'xlogo', 'https://x.com/…'],
                      ['telegram', 'Telegram', 'send', 'https://t.me/…'],
                    ] as const
                  ).map(([k, label, icon, ph]) => (
                    <label key={k} className="fld icon-fld">
                      <span>{label}</span>
                      <span className="with-icon">
                        <Icon name={icon} size={15} />
                        <input value={d[k]} maxLength={200} inputMode="url" autoComplete="off" placeholder={ph} onChange={(e) => set(k)(e.target.value)} />
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          </Section>

          <Section n="03" title="Trading pair" text="What buyers pay with and sellers receive. Every price and payout on INKING is in USDC.">
            <div className="pairs">
              <button type="button" className="pair on" aria-pressed="true">
                <BrandLogo name="usdc" size={34} />
                <span>
                  <strong>USDC</strong>
                  <small>USD Coin · native on Ink</small>
                </span>
                <Icon name="check" size={16} />
              </button>
              <div className="pair soon" aria-disabled="true">
                <span className="pair-logo stocks">
                  <Icon name="stats" size={16} />
                </span>
                <span>
                  <strong>Stocks &amp; ETFs</strong>
                  <small>xStocks pairs</small>
                </span>
                <span className="badge">Later</span>
              </div>
            </div>
            <div className="pay-eth-note">
              <BrandLogo name="eth" size={28} />
              <p>
                <b>Buyers can pay with ETH too.</b> Their ETH is swapped to USDC on Uniswap first, so the pair and every payout stay in USDC.
              </p>
            </div>
          </Section>

          <Section n="04" title="Your first buy" text="Optional. Buy your own coin in the same transaction, before anyone else. The limit is 5% of the supply.">
            <div className="pay-with" role="group" aria-label="Pay with">
              <span className="muted">Pay with</span>
              {(['USDC', 'ETH'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={firstPay === p}
                  onClick={() => {
                    if (p === firstPay) return;
                    setFirstPay(p);
                    set('first')('');
                  }}
                >
                  <BrandLogo name={p === 'USDC' ? 'usdc' : 'eth'} size={16} decorative />
                  {p}
                </button>
              ))}
            </div>
            <label className="fld">
              <span>
                Amount <small className="muted">in {firstPay}</small>
              </span>
              <span className="amount l-amount">
                <input value={d.first} inputMode="decimal" autoComplete="off" placeholder="0" onChange={(e) => set('first')(cleanAmount(e.target.value))} />
                <span className="unit">
                  <BrandLogo name={payEth ? 'eth' : 'usdc'} size={18} decorative />
                  {firstPay}
                </span>
              </span>
            </label>
            <div className="presets">
              {(payEth ? FIRST_BUYS_ETH : FIRST_BUYS).map((p) => (
                <button key={p} type="button" className="num" aria-pressed={d.first === p || (p === '0' && !d.first)} onClick={() => set('first')(p === '0' ? '' : p)}>
                  {p === '0' ? 'None' : payEth ? `${p} ETH` : `$${p}`}
                </button>
              ))}
            </div>
            {payEth && firstWei > 0n && (
              <p className="fld-note">
                {ethQuote.usdc === undefined
                  ? ethQuote.failed
                    ? 'No ETH quote right now. Try again or pay in USDC.'
                    : 'Getting the ETH price from Uniswap on Ink…'
                  : `${d.first} ETH swaps to about ${usdcText(ethQuote.usdc)} on Uniswap (live price). At least ${usdcText(dev)} goes into your first buy.`}
              </p>
            )}
            <div className={`cap ${overCap ? 'bad' : ''}`}>
              <div className="cap-top">
                <span>
                  {dev > 0n ? (
                    <>
                      About <b className="num">{tokens(devTokens)}</b> {symbol}, <b className="num">{((Number(devTokens / 10n ** 18n) / 1e9) * 100).toFixed(2)}%</b> of the supply
                    </>
                  ) : (
                    'No first buy'
                  )}
                </span>
                <span className="num muted">limit 5% · 50M</span>
              </div>
              <span className="meter">
                <i style={{ transform: `scaleX(${Math.min(1, capShare)})` }} />
              </span>
              {overCap && (
                <p className="fld-note bad">
                  {direct
                    ? 'This could pass 5% of the supply: the pool can open up to 2% cheaper than the tier, which gives more coins. A creator can buy 50M coins at launch, at most.'
                    : 'That is more than 5% of the supply. A creator can buy 50M coins at launch, at most.'}
                </p>
              )}
            </div>
          </Section>

          <Section n="05" title="Fees and earnings" text="Fixed for every coin, so traders know what they pay before they trade.">
            <div className="fee-cards">
              <div className="fee-card main">
                <span className="micro">Every buy and sell</span>
                <strong className="num">3%</strong>
                <small>taken in USDC</small>
              </div>
              <div className="fee-card">
                <i className="a" />
                <span>You, the creator</span>
                <strong className="num">1.5%</strong>
              </div>
              <div className="fee-card">
                <i className="b" />
                <span>INKING</span>
                <strong className="num">1.0%</strong>
              </div>
              <div className="fee-card">
                <i className="c" />
                <span>{direct ? 'Stakers, from launch' : 'Uniswap liquidity until the crown, then stakers'}</span>
                <strong className="num">0.5%</strong>
              </div>
            </div>
            <div className="earn">
              <div className="earn-head">
                <span>If your coin trades</span>
                <div className="seg" role="group" aria-label="Trading volume">
                  {VOLUMES.map((v) => (
                    <button key={v} type="button" aria-pressed={volume === v} onClick={() => setVolume(v)}>
                      ${v >= 1e6 ? `${v / 1e6}M` : `${v / 1e3}K`}
                    </button>
                  ))}
                </div>
              </div>
              <p>
                you earn <strong className="num">${(volume * 0.015).toLocaleString('en-US')}</strong> in USDC{direct ? '.' : ', plus 20% of the interest its reserve earns while it is on the curve.'}
              </p>
            </div>
          </Section>

          <div className="l-submit">
            <button ref={reviewBtn} type="button" className="btn primary lg wide" disabled={!!blocker} onClick={() => setReview(true)}>
              Review launch
              <Icon name="arrow" size={16} />
            </button>
            <p className="hint" aria-live="polite">
              {blocker || feeNote}
            </p>
          </div>
        </div>

        <aside className="l-side">
          <section className="l-settings">
            <div className="l-settings-art" aria-hidden="true">
              <InkBg />
              <h2>Launch settings</h2>
              <span className="l-settings-crown">
                <CrownMark />
              </span>
            </div>
            <dl className="kv">
              <div>
                <dt>Network</dt>
                <dd>
                  <BrandLogo name="ink" size={16} decorative /> Ink
                </dd>
              </div>
              <div>
                <dt>Trading pair</dt>
                <dd className="num">
                  <BrandLogo name="usdc" size={16} decorative /> {symbol} / USDC
                </dd>
              </div>
              <div>
                <dt>Buyers pay with</dt>
                <dd>
                  <BrandLogo name="usdc" size={16} decorative /> USDC or <BrandLogo name="eth" size={16} decorative /> ETH
                </dd>
              </div>
              <div>
                <dt>Network fee</dt>
                <dd>Paid by you, in ETH</dd>
              </div>
              <div>
                <dt>Total supply</dt>
                <dd className="num">1,000,000,000</dd>
              </div>
              {direct ? (
                <div>
                  <dt>In the Uniswap pool</dt>
                  <dd className="num">1,000,000,000 · all</dd>
                </div>
              ) : (
                <>
                  <div>
                    <dt>Sold on the curve</dt>
                    <dd className="num">800,000,000</dd>
                  </div>
                  <div>
                    <dt>Kept for Uniswap</dt>
                    <dd className="num">200,000,000</dd>
                  </div>
                </>
              )}
              <div>
                <dt>Starting price</dt>
                <dd className="num">{price(start)}</dd>
              </div>
              <div>
                <dt>Starting market cap</dt>
                <dd className="num">{mcap(start)}</dd>
              </div>
              {direct ? (
                <>
                  <div>
                    <dt>Staking</dt>
                    <dd>Open from day one</dd>
                  </div>
                  <div>
                    <dt>Reserve interest</dt>
                    <dd>None (no curve reserve)</dd>
                  </div>
                </>
              ) : (
                <div>
                  <dt>Crowned at</dt>
                  <dd className="num">{usd(goal, 0)} raised</dd>
                </div>
              )}
              <div>
                <dt>Your fee share</dt>
                <dd className="num">1.5% of every trade</dd>
              </div>
              <div>
                <dt>Launch fee</dt>
                <dd className="num">{fee === undefined ? '—' : usd(fee)}</dd>
              </div>
            </dl>
            <div className="l-lock">
              <Icon name="lock" size={16} />
              <div>
                <strong>Liquidity locked for good</strong>
                <p>
                  {direct
                    ? 'The whole supply goes into the Uniswap v4 pool at launch and can never be pulled.'
                    : 'When the coin is crowned its liquidity moves to Uniswap v4 and can never be pulled.'}
                </p>
              </div>
            </div>
          </section>

          <section className="l-preview">
            <span className="micro">Preview</span>
            <div className="coin-card static">
              <div className="cc-top">
                <CoinArt coin={preview} size={52} />
                <div className="cc-name">
                  <strong>{d.name.trim() || 'Your coin'}</strong>
                  <span className="num muted">${symbol}</span>
                  {direct ? <span className="badge direct">Direct · Uniswap v4</span> : <span className="badge curve">On the curve</span>}
                </div>
              </div>
              <p className="cc-about">{d.about.trim() || 'Your description shows here.'}</p>
              <div className="cc-mid">
                <div>
                  <span className="muted">Market cap</span>
                  <strong className="num">{usdShort(previewMcap)}</strong>
                </div>
                <span className="crowned-tag muted">{direct ? 'Trading from block one' : `${Math.floor(previewPart * 100)}% to the crown`}</span>
              </div>
              {!direct && (
                <span className="meter">
                  <i style={{ transform: `scaleX(${Math.max(0.01, previewPart)})` }} />
                </span>
              )}
            </div>
          </section>
        </aside>
      </div>

      {review && (
        <div className="modal-back" role="presentation" onClick={() => !busy && setReview(false)}>
          <div ref={modal} className="modal" role="dialog" aria-modal="true" aria-labelledby="review-title" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2 id="review-title">Review launch</h2>
              <button type="button" className="icon-btn" aria-label="Close" disabled={busy} onClick={() => setReview(false)}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <div className="modal-coin">
              <CoinArt coin={preview} size={56} />
              <div>
                <strong>{d.name.trim()}</strong>
                <span className="num muted">${d.symbol}</span>
              </div>
            </div>
            <dl className="kv">
              <div>
                <dt>Launch type</dt>
                <dd className="num">{direct ? `Direct · opens at $${TIERS[tier]! / 1000}K market cap` : `Curve · crowned at ${usd(goal, 0)} raised`}</dd>
              </div>
              <div>
                <dt>Pair</dt>
                <dd className="num">{d.symbol} / USDC</dd>
              </div>
              <div>
                <dt>Your first buy</dt>
                <dd className="num">{dev > 0n ? `${usd(dev)} → about ${tokens(devTokens)} ${d.symbol}` : 'None'}</dd>
              </div>
              <div>
                <dt>Trade fee</dt>
                <dd className="num">3% · 1.5% to you</dd>
              </div>
              {fee !== undefined && fee > 0n && (
                <div>
                  <dt>Launch fee</dt>
                  <dd className="num">{usd(fee)}</dd>
                </div>
              )}
            </dl>
            <ol className="steps-list">
              {signSteps.map((s, i) => (
                <li key={s}>
                  <span className="num">{i + 1}</span>
                  {s}
                </li>
              ))}
            </ol>
            <p className="hint">Name, ticker and picture are permanent. Supply is fixed at 1 billion and nobody can mint more.</p>
            <button type="button" className="btn primary lg wide" disabled={!LIVE || !me || busy || !!blocker} onClick={launch}>
              {busy ? 'Waiting for your wallet…' : `Launch ${d.symbol}`}
            </button>
            {LIVE && me && (busy || status) ? (
              <TxNote text={status} kind={statusKind(kind)} url={url} />
            ) : (
              <p className="hint center" aria-live="polite">
                {!LIVE
                  ? 'Sample data: launching turns on once contracts are deployed.'
                  : !me
                    ? 'Connect a wallet with the Connect wallet button at the top, then launch.'
                    : blocker}
              </p>
            )}

            {!LIVE && (
              <p className="hint center">
                Meanwhile, <Link href="/docs#launch">read how launching works</Link>.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
