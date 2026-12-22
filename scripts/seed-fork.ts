// Fills the local Ink fork with a day of real activity on INKING's real contracts, so the web shows chain data:
// 8 coins with pictures (uploaded to our metadata API), curve trades from 9 test wallets, a buy paid with ETH
// through the real Uniswap ETH/USDC pool, two coins crowned and traded on Uniswap v4, staking, a yield harvest.
// Chain time moves forward between trades (about a day in total), so charts and "24h" figures look like real use.
//   needs: fork + `npm run fork:deploy` + indexer + web dev server (for /api/meta), then `npx tsx scripts/seed-fork.ts`
import { deflateSync } from 'node:zlib';
import {
  createTestClient,
  erc20Abi,
  http,
  maxUint160,
  maxUint256,
  parseAbi,
  parseEther,
  parseEventLogs,
  parseUnits,
  publicActions,
  walletActions,
  type Abi,
  type Address,
} from 'viem';
import {
  encodeExactInSingle,
  ETH_USDC_POOL,
  getDeployment,
  inkMainnetAddresses,
  krakCurveAbi,
  krakDirectLauncherAbi,
  krakFactoryAbi,
  krakFlexStakeAbi,
  krakPoolKey,
  permit2Abi,
  universalRouterAbi,
  v4QuoterAbi,
} from '@krakink/shared';
import { FORK_RPC, forkChain } from '@krakink/shared/fork';

const d = getDeployment('fork');
const c = createTestClient({ chain: forkChain, mode: 'anvil', transport: http(FORK_RPC) })
  .extend(publicActions)
  .extend(walletActions);
const WEB = process.env.KRAK_WEB || 'http://127.0.0.1:5000';
const UR = inkMainnetAddresses.uniswapV4.universalRouter.address;
const PERMIT2 = inkMainnetAddresses.uniswapV4.permit2.address;
const QUOTER = inkMainnetAddresses.uniswapV4.v4Quoter.address;
const U = 10n ** 6n;

// anvil's public test wallets #1-#9 (local fork only).
const W = [
  '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
  '0x90F79bf6EB2c4f870365E785982E1f101E93b906',
  '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65',
  '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc',
  '0x976EA74026E726554dB657fA54763abd0C3a0aa9',
  '0x14dC79964da2C08b23698B3D3cc7Ca32193d9955',
  '0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f',
  '0xa0Ee7A142d267C1f36714E4a8F75612F20a79720',
] as const satisfies readonly Address[];

// Seeded randomness, so a re-run makes the same day.
let seed = 0x1ced;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;

async function send(from: Address, address: Address, abi: Abi, functionName: string, args: readonly unknown[] = [], extra: { gas?: bigint; value?: bigint } = {}) {
  const { request } = await c.simulateContract({ account: from, address, abi, functionName, args, value: extra.value } as Parameters<typeof c.simulateContract>[0]);
  const gas = extra.gas ?? ((await c.estimateContractGas({ account: from, address, abi, functionName, args, value: extra.value } as Parameters<typeof c.estimateContractGas>[0])) * 13n) / 10n;
  const hash = await c.writeContract({ ...(request as Parameters<typeof c.writeContract>[0]), gas });
  const r = await c.waitForTransactionReceipt({ hash });
  if (r.status !== 'success') throw new Error(`${functionName} reverted`);
  return r;
}
const bal = (token: Address, who: Address) => c.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [who] });
const warp = async (minutes: number) => {
  await c.increaseTime({ seconds: Math.round(minutes * 60) });
  await c.mine({ blocks: 1 });
};

// ---------- pictures: a two-colour gradient with engraved rings, written as a real PNG ----------
const CRC = new Uint32Array(256).map((_, n) => {
  let x = n;
  for (let k = 0; k < 8; k++) x = x & 1 ? 0xedb88320 ^ (x >>> 1) : x >>> 1;
  return x >>> 0;
});
const crc32 = (b: Uint8Array) => {
  let x = 0xffffffff;
  for (const v of b) x = CRC[(x ^ v) & 255]! ^ (x >>> 8);
  return (x ^ 0xffffffff) >>> 0;
};
function chunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
const hexRgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
// A bold letter drawn as thick strokes (unit box, y down), so each test coin has a clear mark like a real logo.
type Seg = [number, number, number, number];
const arc = (cx: number, cy: number, r: number, a0: number, a1: number, n = 18): Seg[] => {
  const out: Seg[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180;
    const t1 = ((a0 + ((a1 - a0) * (i + 1)) / n) * Math.PI) / 180;
    out.push([cx + r * Math.cos(t0), cy + r * Math.sin(t0), cx + r * Math.cos(t1), cy + r * Math.sin(t1)]);
  }
  return out;
};
const GLYPHS: Record<string, Seg[]> = {
  S: [...arc(0.5, 0.28, 0.24, -25, -270), ...arc(0.5, 0.74, 0.25, -90, 155)],
  R: [[0.22, 1, 0.22, 0], [0.22, 0, 0.52, 0], ...arc(0.52, 0.25, 0.25, -90, 90), [0.52, 0.5, 0.22, 0.5], [0.5, 0.5, 0.8, 1]],
  Q: [...arc(0.5, 0.48, 0.42, 0, 360, 36), [0.58, 0.68, 0.86, 1]],
  G: [...arc(0.5, 0.5, 0.44, -35, -320, 30), [0.84, 0.78, 0.84, 0.56], [0.84, 0.56, 0.56, 0.56]],
  V: [[0.12, 0, 0.5, 1], [0.5, 1, 0.88, 0]],
  D: [[0.22, 0, 0.22, 1], [0.22, 0, 0.42, 0], ...arc(0.42, 0.5, 0.5, -90, 90, 24), [0.42, 1, 0.22, 1]],
  F: [[0.26, 1, 0.26, 0], [0.26, 0, 0.82, 0], [0.26, 0.47, 0.7, 0.47]],
  C: arc(0.52, 0.5, 0.44, -40, -320, 30),
  H: [[0.2, 0, 0.2, 1], [0.8, 0, 0.8, 1], [0.2, 0.5, 0.8, 0.5]],
};
function segDist(px: number, py: number, [x1, y1, x2, y2]: Seg) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function picture(a: string, b: string, rings: number, letter: string): Uint8Array {
  const S = 128;
  const [A, B] = [hexRgb(a), hexRgb(b)];
  const glyph = GLYPHS[letter] ?? [];
  const box = S * 0.46;
  const ox = (S - box) / 2;
  const oy = (S - box) / 2;
  const half = 0.075; // stroke half-width, in box units
  const ink = (x: number, y: number) => {
    const u = (x - ox) / box;
    const v = (y - oy) / box;
    let d = Infinity;
    for (const g of glyph) d = Math.min(d, segDist(u, v, g));
    return Math.max(0, Math.min(1, (half - d) * box + 0.5)); // anti-aliased edge
  };
  const raw = new Uint8Array(S * (S * 3 + 1));
  for (let y = 0; y < S; y++) {
    raw[y * (S * 3 + 1)] = 0;
    for (let x = 0; x < S; x++) {
      const t = (x + y) / (2 * S);
      const dx = x - S / 2 + 0.5;
      const dy = y - S / 2 + 0.5;
      const r = Math.hypot(dx, dy) / (S / 2);
      const ang = Math.atan2(dy, dx);
      const wave = Math.sin((r + 0.03 * Math.sin(ang * rings)) * Math.PI * 14);
      const line = r > 0.62 && r < 0.95 && wave > 0.8 ? 0.3 : 0;
      const shade = ink(x - 2, y - 3) * 0.35; // soft drop shadow
      const mark = ink(x, y);
      for (let k = 0; k < 3; k++) {
        let c = A[k]! + (B[k]! - A[k]!) * t;
        c = c + (255 - c) * line;
        c = c * (1 - shade);
        c = c + (255 - c) * mark;
        raw[y * (S * 3 + 1) + 1 + x * 3 + k] = Math.round(c);
      }
    }
  }
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, S);
  v.setUint32(4, S);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

async function uploadMeta(coin: Coin): Promise<string> {
  const fd = new FormData();
  fd.set('name', coin.name);
  fd.set('symbol', coin.symbol);
  fd.set('description', coin.about);
  fd.set('website', '');
  fd.set('x', '');
  fd.set('telegram', '');
  fd.set('image', new Blob([picture(coin.colors[0], coin.colors[1], coin.rings, coin.symbol[0]!) as BlobPart], { type: 'image/png' }), `${coin.symbol}.png`);
  const r = await fetch(`${WEB}/api/meta`, { method: 'POST', body: fd });
  const j = (await r.json()) as { uri?: string; error?: string };
  if (!j.uri) throw new Error(`metadata upload failed: ${j.error ?? r.status}`);
  return j.uri;
}

// ---------- the day ----------
type Coin = { name: string; symbol: string; about: string; colors: [string, string]; rings: number; target: number; creator: number; dev: bigint };
const COINS: Coin[] = [
  { name: 'Sepia', symbol: 'SEPIA', about: 'Brown ink, old letters, long memory. The first coin crowned on INKING.', colors: ['#6d3b1f', '#c27a4a'], rings: 9, target: 1, creator: 0, dev: 400n },
  { name: 'Regent', symbol: 'REGENT', about: 'Rules while the king is away.', colors: ['#2c2f8f', '#7a80f0'], rings: 12, target: 1, creator: 1, dev: 250n },
  { name: 'Quill', symbol: 'QUILL', about: 'For everyone who still writes things down. Almost crowned.', colors: ['#0d8584', '#52d0c4'], rings: 7, target: 0.9, creator: 0, dev: 300n },
  { name: 'Guilder', symbol: 'GUILD', about: 'An old coin of the low countries, minted again on Ink.', colors: ['#c98a12', '#f6cf5a'], rings: 10, target: 0.66, creator: 2, dev: 0n },
  { name: 'Vellum', symbol: 'VELLUM', about: 'Fine paper for fine people.', colors: ['#c2338a', '#f58cc9'], rings: 8, target: 0.45, creator: 3, dev: 150n },
  { name: 'Signet', symbol: 'SIGNET', about: 'A ring that seals the deal.', colors: ['#5b2bd9', '#9a7bff'], rings: 11, target: 0.3, creator: 0, dev: 100n },
  { name: 'Ducat', symbol: 'DUCAT', about: 'Gold coin of Venice, purple coin of Ink.', colors: ['#e0464a', '#ff9a6b'], rings: 6, target: 0.16, creator: 4, dev: 0n },
  { name: 'Florin', symbol: 'FLORIN', about: 'Launched at dawn. The curve is still near its start.', colors: ['#0f9d63', '#5fdca4'], rings: 13, target: 0.05, creator: 5, dev: 50n },
];
const GOAL = 50_000n * U;

// SEED_PREVIEW=<folder> writes the 8 coin pictures there and stops, to look at them before a run.
if (process.env.SEED_PREVIEW) {
  const { writeFileSync } = await import('node:fs');
  for (const coin of COINS) writeFileSync(`${process.env.SEED_PREVIEW}/${coin.symbol}.png`, picture(coin.colors[0], coin.colors[1], coin.rings, coin.symbol[0]!));
  console.log(`pictures written to ${process.env.SEED_PREVIEW}`);
  process.exit(0);
}

type Live = Coin & { token: Address; curve: Address; done: boolean };
const live: Live[] = [];
const approved = new Set<string>();
async function approveOnce(who: Address, token: Address, spender: Address) {
  const k = `${who}-${token}-${spender}`;
  if (approved.has(k)) return;
  await send(who, token, erc20Abi, 'approve', [spender, maxUint256]);
  approved.add(k);
}

const principal = (curve: Address) => c.readContract({ address: curve, abi: krakCurveAbi, functionName: 'principal' }) as Promise<bigint>;
const usdc = d.quote;
let trades = 0;

// SEED_RESUME=1 picks up the coins already on the fork (from the indexer) and runs only the steps after trading.
const RESUME = process.env.SEED_RESUME === '1';
if (RESUME) {
  const API = process.env.KRAK_INDEXER || 'http://127.0.0.1:5010';
  const rows = (await (await fetch(`${API}/tokens?limit=200`)).json()) as { address: Address; curve: Address; symbol: string }[];
  for (const coin of COINS) {
    const row = rows.find((r) => r.symbol === coin.symbol);
    if (row) live.push({ ...coin, token: row.address, curve: row.curve, done: false });
  }
  console.log(`Resuming with ${live.length} coins from the indexer.`);
} else {
  console.log('Funding wallets #4-#9 with USDC from the forked Tydro aUSDC contract...');
  const aUsdc = await c.readContract({
    address: inkMainnetAddresses.tydro.pool.address,
    abi: parseAbi(['function getReserveAToken(address) view returns (address)']),
    functionName: 'getReserveAToken',
    args: [usdc],
  });
  await c.impersonateAccount({ address: aUsdc });
  await c.setBalance({ address: aUsdc, value: parseEther('1') });
  for (const w of W.slice(3)) {
    if ((await bal(usdc, w)) >= 100_000n * U) continue;
    const hash = await c.writeContract({ account: aUsdc, address: usdc, abi: erc20Abi, functionName: 'transfer', args: [w, parseUnits('200000', 6)], chain: forkChain });
    await c.waitForTransactionReceipt({ hash });
  }
  await c.stopImpersonatingAccount({ address: aUsdc });

  console.log('Launching 8 coins over the first hours...');
  for (const coin of COINS) {
    const creator = W[coin.creator]!;
    const metadataURI = await uploadMeta(coin);
    const dev = coin.dev * U;
    if (dev > 0n) await send(creator, usdc, erc20Abi, 'approve', [d.factory, dev]);
    const r = await send(creator, d.factory, krakFactoryAbi as Abi, 'launchToken', [{ name: coin.name, symbol: coin.symbol, metadataURI, initialBuyAmount: dev }]);
    const [ev] = parseEventLogs({ abi: krakFactoryAbi, eventName: 'TokenLaunched', logs: r.logs });
    live.push({ ...coin, token: ev!.args.token, curve: ev!.args.curve, done: false });
    console.log(`  ${coin.symbol} ${ev!.args.token}`);
    await warp(40 + rnd() * 80);
  }

  console.log('Trading on the curves...');
  for (let round = 0; round < 16; round++) {
    for (const coin of live) {
      if (coin.done) continue;
      const want = BigInt(Math.round(coin.target * 1e6)) * (GOAL / 1_000_000n);
      const have = await principal(coin.curve);
      const who = pick(W);
      const held = await bal(coin.token, who);
      if (held > 0n && rnd() < 0.25 && have < want) {
        await approveOnce(who, coin.token, coin.curve);
        await send(who, coin.curve, krakCurveAbi as Abi, 'sell', [(held * BigInt(20 + Math.floor(rnd() * 40))) / 100n, 0n]);
      } else if (have < want) {
        const left = want - have;
        const crown = coin.target >= 1 && (left < 8_000n * U || round >= 14);
        let size = crown ? left + 2_000n * U : (left * BigInt(6 + Math.floor(rnd() * 16))) / 100n + BigInt(Math.floor(20 + rnd() * 400)) * U;
        // Only the crowning buy may finish a curve: it is the one sent with room for the move to Uniswap.
        const cap = coin.target >= 1 ? left - 3_000n * U : left;
        if (!crown && size > cap) size = cap;
        await approveOnce(who, usdc, coin.curve);
        await send(who, coin.curve, krakCurveAbi as Abi, 'buy', [size, 0n], crown ? { gas: 2_000_000n } : {});
        if (crown) {
          coin.done = true;
          let moved = await c.readContract({ address: coin.curve, abi: krakCurveAbi, functionName: 'migrated' });
          if (!moved) {
            await send(who, coin.curve, krakCurveAbi as Abi, 'migrate');
            moved = true;
            console.log(`  ${coin.symbol} crowned; the move to Uniswap v4 was sent separately`);
          } else console.log(`  ${coin.symbol} crowned and moved to Uniswap v4 in the same buy`);
        }
      } else {
        coin.done = coin.target < 1;
      }
      trades++;
      await warp(3 + rnd() * 9);
    }
  }
  console.log(`  ${trades} curve trades`);

  console.log('Paying with ETH: 0.2 ETH -> USDC on the real Uniswap ETH/USDC pool, then a QUILL buy...');
  {
    const who = W[6]!;
    const quill = live.find((x) => x.symbol === 'QUILL')!;
    const wei = parseEther('0.2');
    const { result } = await c.simulateContract({
      account: who,
      address: QUOTER,
      abi: v4QuoterAbi,
      functionName: 'quoteExactInputSingle',
      args: [{ poolKey: ETH_USDC_POOL, zeroForOne: true, exactAmount: wei, hookData: '0x' }],
    });
    const minUsdc = result[0] - result[0] / 100n;
    const now = (await c.getBlock()).timestamp;
    const swap = encodeExactInSingle({ key: ETH_USDC_POOL, zeroForOne: true, amountIn: wei, minAmountOut: minUsdc, deadline: now + 600n });
    const before = await bal(usdc, who);
    await send(who, UR, universalRouterAbi as Abi, 'execute', [swap.commands, swap.inputs, swap.deadline], { value: wei });
    const got = (await bal(usdc, who)) - before;
    console.log(`  0.2 ETH -> ${Number(got) / 1e6} USDC (quoted ${Number(result[0]) / 1e6})`);
    await approveOnce(who, usdc, quill.curve);
    await send(who, quill.curve, krakCurveAbi as Abi, 'buy', [minUsdc, 0n]);
    await warp(6);
  }
}

console.log('Crowning the coins meant to be crowned...');
for (const coin of live.filter((x) => x.target >= 1)) {
  const curve = { address: coin.curve, abi: krakCurveAbi } as const;
  if (!(await c.readContract({ ...curve, functionName: 'graduated' }))) {
    const left = GOAL - (await principal(coin.curve));
    await approveOnce(W[2]!, usdc, coin.curve);
    // Pay a little more than needed: the curve takes only what finishes it.
    await send(W[2]!, coin.curve, krakCurveAbi as Abi, 'buy', [(left * 11n) / 10n + 2_000n * U, 0n], { gas: 2_000_000n });
    await warp(5);
  }
  if (!(await c.readContract({ ...curve, functionName: 'migrated' }))) await send(W[2]!, coin.curve, krakCurveAbi as Abi, 'migrate');
  console.log(`  ${coin.symbol} crowned and on Uniswap v4`);
}

/** Stakes part of three wallets' coins, then `n` random buys and sells through the official Universal Router. */
async function v4Activity(token: Address, n: number) {
  const key = krakPoolKey(token, d.quote, d.hook);
  const quoteIs0 = key.currency0.toLowerCase() === d.quote.toLowerCase();
  for (const who of [W[1]!, W[4]!, W[7]!]) {
    const held = await bal(token, who);
    if (held === 0n) continue;
    await approveOnce(who, token, d.stake);
    await send(who, d.stake, krakFlexStakeAbi as Abi, 'stake', [token, (held * BigInt(30 + Math.floor(rnd() * 40))) / 100n]);
  }
  for (let k = 0; k < n; k++) {
    const who = pick(W);
    const buy = rnd() < 0.62;
    const inToken = buy ? d.quote : token;
    const held = await bal(inToken, who);
    const amountIn = buy ? BigInt(Math.floor(50 + rnd() * 1500)) * U : (held * BigInt(10 + Math.floor(rnd() * 30))) / 100n;
    if (amountIn === 0n) continue;
    const zeroForOne = buy === quoteIs0;
    const { result } = await c.simulateContract({
      account: who,
      address: QUOTER,
      abi: v4QuoterAbi,
      functionName: 'quoteExactInputSingle',
      args: [{ poolKey: key, zeroForOne, exactAmount: amountIn, hookData: '0x' }],
    });
    await approveOnce(who, inToken, PERMIT2);
    const now = (await c.getBlock()).timestamp;
    const pk = `${who}-${inToken}-permit`;
    if (!approved.has(pk)) {
      await send(who, PERMIT2, permit2Abi as Abi, 'approve', [inToken, UR, maxUint160, Number(now + 30n * 86400n)]);
      approved.add(pk);
    }
    const swap = encodeExactInSingle({ key, zeroForOne, amountIn, minAmountOut: (result[0] * 98n) / 100n, deadline: now + 600n });
    await send(who, UR, universalRouterAbi as Abi, 'execute', [swap.commands, swap.inputs, swap.deadline]);
    await warp(4 + rnd() * 10);
  }
}

console.log('Crowned coins: staking, then trading on Uniswap v4...');
for (const coin of live.filter((x) => x.target >= 1)) await v4Activity(coin.token, 10);

// Direct launches: straight into a locked Uniswap v4 pool at an opening market cap tier.
const DIRECTS: (Coin & { tier: number })[] = [
  { name: 'Crest', symbol: 'CREST', about: 'Launched straight into Uniswap v4. No curve, no wait.', colors: ['#1e5ef0', '#79b0ff'], rings: 10, target: 0, creator: 6, dev: 300n, tier: 1 },
  { name: 'Herald', symbol: 'HERALD', about: 'Announces the king. Opened at a calm $25K.', colors: ['#2c2f8f', '#5fdca4'], rings: 8, target: 0, creator: 7, dev: 0n, tier: 2 },
  { name: 'Gilt', symbol: 'GILT', about: 'Thin gold on everything. Opened at $10K.', colors: ['#c98a12', '#ff9a6b'], rings: 12, target: 0, creator: 8, dev: 150n, tier: 0 },
];
if (d.directLauncher) {
  console.log('Direct launches...');
  for (const coin of DIRECTS) {
    const creatorW = W[coin.creator]!;
    const metadataURI = await uploadMeta(coin);
    const dev = coin.dev * U;
    if (dev > 0n) await send(creatorW, usdc, erc20Abi, 'approve', [d.directLauncher, dev]);
    const r = await send(creatorW, d.directLauncher, krakDirectLauncherAbi as Abi, 'launchDirect', [
      { name: coin.name, symbol: coin.symbol, metadataURI, initialBuyAmount: dev },
      coin.tier,
    ]);
    const [ev] = parseEventLogs({ abi: krakDirectLauncherAbi, eventName: 'DirectLaunched', logs: r.logs });
    console.log(`  ${coin.symbol} ${ev!.args.token} (opens at $${Number(ev!.args.startMarketCap) / 1e9}K)`);
    await warp(10 + rnd() * 30);
    await v4Activity(ev!.args.token, 12);
  }
}

console.log('Harvesting reserve interest and one creator claim...');
for (const coin of live.filter((x) => x.target < 1)) {
  await send(W[8]!, coin.curve, krakCurveAbi as Abi, 'harvestYield').catch(() => {});
}
await send(W[0]!, live[0]!.curve, krakCurveAbi as Abi, 'claimCreatorFees').catch(() => {});

console.log(`Done: ${live.length} coins, ${trades} curve trades, Uniswap v4 trading, staking, a buy paid with ETH.`);
