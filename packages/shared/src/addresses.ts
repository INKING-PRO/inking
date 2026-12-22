import type { Address } from 'viem';

/**
 * Official contract addresses on Ink, collected in Fase 0 (2026-12-20).
 *
 * Rules (SPEC 16.1): never invent an address. Every entry names the official page that publishes it,
 * and `npm run check:ink` re-reads each one on-chain (code exists, symbol/decimals match, links between
 * contracts agree). `null` = no official deployment found on that network → use the mocks in
 * packages/contracts/src/mocks.
 */
export type Entry = {
  address: Address;
  /** Official page that publishes this address. */
  source: string;
  /** For tokens: what symbol() and decimals() must return. */
  token?: { symbol: string; decimals: number };
  note?: string;
};

const SRC = {
  ethena: 'https://docs.ethena.fi/solution-design/key-addresses',
  tenet: 'https://docs.tenet.network/technical-documentation/deployments',
  inkContracts: 'https://docs.inkonchain.com/useful-information/ink-contracts',
  inkPaymaster: 'https://docs.inkonchain.com/build/paymaster-integration',
  tydro: 'https://docs.tydro.com/vii.-developers/developer-overview/smart-contracts/contract-addresses',
  uniswap: 'https://developers.uniswap.org/deployments.json',
  xstocks: (ticker: string) => `https://api.xstocks.fi/api/v2/public/assets/${ticker}`,
} as const;

/** One xStock: the rebasing token and Backed's official non-rebasing ERC-4626 wrapper (wrapperV2). */
export type XStock = { token: Entry; wrapper: Entry };

function xstock(ticker: string, token: Address, wrapper: Address): XStock {
  return {
    token: {
      address: token,
      source: SRC.xstocks(ticker),
      token: { symbol: ticker, decimals: 18 },
      note: 'Rebasing: balanceOf() follows multiplier(); can be paused; has a sanctions list.',
    },
    wrapper: {
      address: wrapper,
      source: SRC.xstocks(ticker),
      token: { symbol: `w${ticker}`, decimals: 18 },
      note: 'ERC-4626 wrapper, non-rebasing. asset() must equal the token.',
    },
  };
}

export const inkMainnetAddresses = {
  tokens: {
    USDe: {
      address: '0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34',
      source: SRC.ethena,
      token: { symbol: 'USDe', decimals: 18 },
      note: 'Ethena "most L2s" row (Ink not named there); same address in Tydro docs and the Aave address book. LayerZero OFT.',
    },
    sUSDe: {
      address: '0x211Cc4DD073734dA055fbF44a2b4667d5E5fE5d2',
      source: SRC.ethena,
      token: { symbol: 'sUSDe', decimals: 18 },
    },
    USDT0: {
      address: '0x0200C29006150606B650577BBE7B6248F58470c1',
      source: SRC.tenet,
      token: { symbol: 'USD₮0', decimals: 6 },
      note: 'Symbol uses the ₮ character. Also listed in the Ink docs.',
    },
    USDC: {
      address: '0x2D270e6886d130D724215A266106e6832161EAEd',
      source: SRC.inkContracts,
      token: { symbol: 'USDC', decimals: 6 },
      note: 'Native USDC.',
    },
  },
  /** Tydro = Ink Foundation's white-label Aave v3 (POOL_REVISION 11 on 2026-12-20). */
  tydro: {
    poolAddressesProvider: { address: '0x4172E6aAEC070ACB31aaCE343A58c93E4C70f44D', source: SRC.tydro },
    pool: { address: '0x2816cf15F6d2A220E789aA011D5EE4eB6c47FEbA', source: SRC.tydro, note: 'L2Pool. Must equal provider.getPool().' },
    protocolDataProvider: { address: '0x96086C25d13943C80Ff9a19791a40Df6aFC08328', source: SRC.tydro },
    uiPoolDataProvider: { address: '0x2E549104c516b8657A7D888494DfbAbD7C70b464', source: SRC.tydro },
    oracle: { address: '0x4758213271BFdC72224A7a8742dC865fC97756e1', source: SRC.tydro },
    aUSDe: {
      address: '0x726D965F0D759A0489d178365f00b4c3c3207BB7',
      source: SRC.tydro,
      token: { symbol: 'aInkWlUSDe', decimals: 18 },
      note: 'Must equal pool.getReserveAToken(USDe).',
    },
    aUSDT0: {
      address: '0x99cBF1Ff4527675Ed3301671105C9F7748fb8a04',
      source: SRC.tydro,
      token: { symbol: 'aInkWlUSDT', decimals: 6 },
      note: 'Must equal pool.getReserveAToken(USDT0).',
    },
  },
  uniswapV4: {
    poolManager: { address: '0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32', source: SRC.uniswap },
    positionManager: { address: '0x1b35d13a2E2528f192637F14B05f0Dc0e7dEB566', source: SRC.uniswap },
    stateView: { address: '0x76Fd297e2D437cd7f76d50F01AfE6160f86e9990', source: SRC.uniswap },
    v4Quoter: { address: '0x8928074CA1b241D8Ec02815881c1Af11E8bC5219', source: SRC.uniswap },
    universalRouter: {
      address: '0x661E93cca42AfacB172121EF892830cA3b70F08d',
      source: SRC.uniswap,
      note: 'v2.1.2, the active entry in deployments.json. The docs page shows a different address (0x1129…1fa0); deployments.json wins.',
    },
    permit2: { address: '0x000000000022D473030F116dDEE9F6B43aC78BA3', source: SRC.uniswap },
  },
  xStocks: {
    SPYx: xstock('SPYx', '0x90A2a4c76b5D8c0bc892A69EA28Aa775a8f2dD48', '0xE7E553Cd128F0011777323A0b44a7b96EA1CB540'),
    QQQx: xstock('QQQx', '0xa753A7395cAe905Cd615Da0B82A53E0560f250af', '0x4C1AE29c159838fC1b224636E28E086EB69101f7'),
    AAPLx: xstock('AAPLx', '0x9d275685dC284C8eB1C79f6ABA7a63Dc75ec890a', '0x943BF64D566c32A2Bcd41AC92FB63C111cC9De8f'),
    TSLAx: xstock('TSLAx', '0x8aD3c73F833d3F9A523aB01476625F269aEB7Cf0', '0xc3FdBe3A68EE5dE461D30415a8165cf9Aefe1171'),
    NVDAx: xstock('NVDAx', '0xc845b2894dBddd03858fd2D643B4eF725fE0849d', '0xa8ddb5Cd96b5222AFe198316E9A57CAA642850D5'),
    CRCLx: xstock('CRCLx', '0xfEbDEd1B0986a8ee107f5AB1a1c5a813491DeCEB', '0xb11134F14d5B94DB60d4599DfdC3bF1bbA2150e8'),
    COINx: xstock('COINx', '0x364f210f430eC2448Fc68A49203040F6124096F0', '0x44C7eD7fFDF8465c9d27F60AEC845EEd3d49d56e'),
    MSTRx: xstock('MSTRx', '0xAE2f842EF90C0d5213259Ab82639D5BBF649b08E', '0x30987adF0B11dc698438a99BA04ec3a1AB2c7EaB'),
    GOOGLx: xstock('GOOGLx', '0xe92f673Ca36C5E2Efd2DE7628f815f84807e803F', '0xf8c5308F80E459bb53d9EbE689854d9cBb2Caa6f'),
  },
  /** Ink Paymaster: users pay gas in stablecoins (not free sponsorship). Mainnet only. */
  paymaster: {
    entryPointV07Paymaster: {
      address: '0x4d850D985C334f0eb8b49CFb5cbfe8D23169cc9b',
      source: SRC.inkPaymaster,
      note: 'Gas paid in USDC, USDT0 or USDG. Not USDe.',
    },
    eip7702Paymaster: {
      address: '0xFd1Ee688E0aC5905c28a0b99316E451beEc650d0',
      source: SRC.inkPaymaster,
      note: 'EIP-7702 + EntryPoint v0.8. Gas paid in USDC only.',
    },
    simple7702Delegate: { address: '0xe6Cae83BdE06E4c305530e199D7217f42808555B', source: SRC.inkPaymaster },
  },
  aa: {
    entryPointV07: { address: '0x0000000071727De22E5E9d8BAf0edAc6f37da032', source: SRC.inkContracts },
    entryPointV08: { address: '0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108', source: SRC.inkPaymaster },
  },
} as const satisfies {
  tokens: Record<string, Entry>;
  tydro: Record<string, Entry>;
  uniswapV4: Record<string, Entry>;
  xStocks: Record<string, XStock>;
  paymaster: Record<string, Entry>;
  aa: Record<string, Entry>;
};

/**
 * Ink Sepolia has no official USDe, USDT0, Tydro, Uniswap v4, xStocks or Ink Paymaster (checked 2026-12-20).
 * Testnet work therefore deploys our mocks (and v4-core's PoolManager) ourselves, or forks mainnet.
 */
export const inkSepoliaAddresses = {
  tokens: { USDe: null, USDT0: null },
  tydro: null,
  uniswapV4: null,
  xStocks: null,
  paymaster: null,
  aa: {
    entryPointV07: { address: '0x0000000071727De22E5E9d8BAf0edAc6f37da032', source: SRC.inkContracts } satisfies Entry,
    entryPointV08: {
      address: '0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108',
      source: 'https://docs.pimlico.io/guides/supported-chains',
    } satisfies Entry,
  },
} as const;
