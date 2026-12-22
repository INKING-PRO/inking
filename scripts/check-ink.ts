// Fase 0 exit check: re-reads every official address in packages/shared on-chain.
//   npm run check:ink
// A script can prove something EXISTS, not that it is absent: anything it cannot read is "unknown", never "fail".
// "fail" only when the chain gives a concrete contradiction (no code at the address, wrong symbol, wrong link).
import { createPublicClient, http, parseAbi, type Address, type PublicClient } from 'viem';
import { ink, inkSepolia, inkMainnetAddresses, inkSepoliaAddresses, type Entry } from '@krakink/shared';

type Status = 'ok' | 'fail' | 'unknown';
const rows: { net: string; name: string; status: Status; detail: string }[] = [];
const add = (net: string, name: string, status: Status, detail: string) => rows.push({ net, name, status, detail });

const erc20 = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)']);
const provider = parseAbi(['function getPool() view returns (address)']);
const pool = parseAbi(['function getReserveAToken(address) view returns (address)']);
const aToken = parseAbi(['function UNDERLYING_ASSET_ADDRESS() view returns (address)']);
const dataProvider = parseAbi([
  'function getReserveCaps(address) view returns (uint256 borrowCap, uint256 supplyCap)',
  'function getATokenTotalSupply(address) view returns (uint256)',
  'function getPaused(address) view returns (bool)',
  'function getReserveData(address) view returns (uint256 unbacked, uint256 accruedToTreasuryScaled, uint256 totalAToken, uint256 totalStableDebt, uint256 totalVariableDebt, uint256 liquidityRate, uint256 variableBorrowRate, uint256 stableBorrowRate, uint256 averageStableBorrowRate, uint256 liquidityIndex, uint256 variableBorrowIndex, uint40 lastUpdateTimestamp)',
]);
const erc4626 = parseAbi(['function asset() view returns (address)']);

const same = (a: Address, b: Address) => a.toLowerCase() === b.toLowerCase();

async function checkEntry(c: PublicClient, net: string, name: string, e: Entry) {
  let code: string | undefined;
  try {
    code = await c.getCode({ address: e.address });
  } catch (err) {
    return add(net, name, 'unknown', `RPC error: ${(err as Error).message.split('\n')[0]}`);
  }
  if (!code || code === '0x') return add(net, name, 'fail', `no contract code at ${e.address}`);
  if (!e.token) return add(net, name, 'ok', `code ${(code.length - 2) / 2} bytes`);
  try {
    const [symbol, decimals] = await Promise.all([
      c.readContract({ address: e.address, abi: erc20, functionName: 'symbol' }),
      c.readContract({ address: e.address, abi: erc20, functionName: 'decimals' }),
    ]);
    const good = symbol === e.token.symbol && decimals === e.token.decimals;
    add(net, name, good ? 'ok' : 'fail', `${symbol} / ${decimals} decimals${good ? '' : ` (expected ${e.token.symbol} / ${e.token.decimals})`}`);
  } catch (err) {
    add(net, name, 'unknown', `code exists, symbol/decimals unreadable: ${(err as Error).message.split('\n')[0]}`);
  }
}

async function link(net: string, name: string, read: () => Promise<Address>, expected: Address) {
  try {
    const got = await read();
    add(net, name, same(got, expected) ? 'ok' : 'fail', same(got, expected) ? `= ${expected}` : `got ${got}, expected ${expected}`);
  } catch (err) {
    add(net, name, 'unknown', (err as Error).message.split('\n')[0]);
  }
}

const pct = (ray: bigint) => `${(Number(ray) / 1e25).toFixed(2)}%`;

async function mainnet() {
  const net = 'ink';
  const c = createPublicClient({ chain: ink, transport: http() }) as PublicClient;
  const id = await c.getChainId();
  add(net, 'chainId', id === 57073 ? 'ok' : 'fail', String(id));

  const m = inkMainnetAddresses;
  for (const [k, e] of Object.entries(m.tokens)) await checkEntry(c, net, `token ${k}`, e);
  for (const [k, e] of Object.entries(m.tydro)) await checkEntry(c, net, `tydro ${k}`, e);
  for (const [k, e] of Object.entries(m.uniswapV4)) await checkEntry(c, net, `uniswapV4 ${k}`, e);
  for (const [k, x] of Object.entries(m.xStocks)) {
    await checkEntry(c, net, `xStock ${k}`, x.token);
    await checkEntry(c, net, `xStock w${k}`, x.wrapper);
    await link(net, `w${k}.asset() = ${k}`, () => c.readContract({ address: x.wrapper.address, abi: erc4626, functionName: 'asset' }), x.token.address);
  }
  for (const [k, e] of Object.entries(m.paymaster)) await checkEntry(c, net, `paymaster ${k}`, e);
  for (const [k, e] of Object.entries(m.aa)) await checkEntry(c, net, `aa ${k}`, e);

  // Links between Tydro contracts.
  const t = m.tydro;
  await link(net, 'tydro provider.getPool()', () => c.readContract({ address: t.poolAddressesProvider.address, abi: provider, functionName: 'getPool' }), t.pool.address);
  for (const [sym, asset, a] of [
    ['USDe', m.tokens.USDe.address, t.aUSDe.address],
    ['USDT0', m.tokens.USDT0.address, t.aUSDT0.address],
  ] as const) {
    await link(net, `tydro getReserveAToken(${sym})`, () => c.readContract({ address: t.pool.address, abi: pool, functionName: 'getReserveAToken', args: [asset] }), a);
    await link(net, `tydro a${sym}.UNDERLYING`, () => c.readContract({ address: a, abi: aToken, functionName: 'UNDERLYING_ASSET_ADDRESS' }), asset);
  }

  // Live market facts the blueprint depends on (information, not pass/fail).
  for (const [sym, asset, dec] of [
    ['USDe', m.tokens.USDe.address, 18],
    ['USDT0', m.tokens.USDT0.address, 6],
    ['USDC', m.tokens.USDC.address, 6],
  ] as const) {
    try {
      const [caps, supplied, paused, data] = await Promise.all([
        c.readContract({ address: t.protocolDataProvider.address, abi: dataProvider, functionName: 'getReserveCaps', args: [asset] }),
        c.readContract({ address: t.protocolDataProvider.address, abi: dataProvider, functionName: 'getATokenTotalSupply', args: [asset] }),
        c.readContract({ address: t.protocolDataProvider.address, abi: dataProvider, functionName: 'getPaused', args: [asset] }),
        c.readContract({ address: t.protocolDataProvider.address, abi: dataProvider, functionName: 'getReserveData', args: [asset] }),
      ]);
      const sup = Number(supplied) / 10 ** dec;
      const cap = Number(caps[1]);
      add(
        net,
        `tydro market ${sym}`,
        'ok',
        `supply APR ${pct(data[5])}, supplied ${(sup / 1e6).toFixed(2)}M of cap ${(cap / 1e6).toFixed(2)}M (room ${((cap - sup) / 1e6).toFixed(2)}M), paused ${paused}`,
      );
    } catch (err) {
      add(net, `tydro market ${sym}`, 'unknown', (err as Error).message.split('\n')[0]);
    }
  }
}

async function sepolia() {
  const net = 'inkSepolia';
  const c = createPublicClient({ chain: inkSepolia, transport: http() }) as PublicClient;
  const id = await c.getChainId();
  add(net, 'chainId', id === 763373 ? 'ok' : 'fail', String(id));
  for (const [k, e] of Object.entries(inkSepoliaAddresses.aa)) await checkEntry(c, net, `aa ${k}`, e);
  add(net, 'USDe, USDT0, Tydro, Uniswap v4, xStocks, Paymaster', 'unknown', 'no official deployment listed → use mocks');
}

await mainnet().catch((err) => add('ink', 'run', 'unknown', (err as Error).message));
await sepolia().catch((err) => add('inkSepolia', 'run', 'unknown', (err as Error).message));

const mark = { ok: 'OK     ', fail: 'GAGAL  ', unknown: 'UNKNOWN' } as const;
for (const r of rows) console.log(`${mark[r.status]} ${r.net.padEnd(10)} ${r.name.padEnd(34)} ${r.detail}`);
const fails = rows.filter((r) => r.status === 'fail').length;
const unknowns = rows.filter((r) => r.status === 'unknown').length;
console.log(`\n${rows.length} baris: ${rows.length - fails - unknowns} ok, ${fails} gagal, ${unknowns} unknown`);
process.exit(fails > 0 ? 1 : 0);
