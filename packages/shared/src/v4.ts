import { encodeAbiParameters, encodePacked, parseAbi, type Address, type Hex } from 'viem';

/**
 * Uniswap v4 trading through the official Universal Router on Ink (v2.1.2).
 * Struct layouts were read from the verified sources on explorer.inkonchain.com (2026-12-20): Ink's router uses
 * the newer IV4Router params with `minHopPriceX36`, which older docs do not show.
 */

export type PoolKey = { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };

/** Same pool key KrakV4Migrator builds: fee 0, tick spacing 200, KrakV4Hook. */
export function krakPoolKey(token: Address, quote: Address, hook: Address): PoolKey {
  const [currency0, currency1] = token.toLowerCase() < quote.toLowerCase() ? [token, quote] : [quote, token];
  return { currency0, currency1, fee: 0, tickSpacing: 200, hooks: hook };
}

export const universalRouterAbi = parseAbi([
  'function execute(bytes commands, bytes[] inputs, uint256 deadline) payable',
]);

export const permit2Abi = parseAbi([
  'function approve(address token, address spender, uint160 amount, uint48 expiration)',
  'function allowance(address user, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)',
]);

export const v4QuoterAbi = [
  {
    type: 'function',
    name: 'quoteExactInputSingle',
    stateMutability: 'nonpayable',
    inputs: [
      {
        name: 'params',
        type: 'tuple',
        components: [
          {
            name: 'poolKey',
            type: 'tuple',
            components: [
              { name: 'currency0', type: 'address' },
              { name: 'currency1', type: 'address' },
              { name: 'fee', type: 'uint24' },
              { name: 'tickSpacing', type: 'int24' },
              { name: 'hooks', type: 'address' },
            ],
          },
          { name: 'zeroForOne', type: 'bool' },
          { name: 'exactAmount', type: 'uint128' },
          { name: 'hookData', type: 'bytes' },
        ],
      },
    ],
    outputs: [
      { name: 'amountOut', type: 'uint256' },
      { name: 'gasEstimate', type: 'uint256' },
    ],
  },
] as const;

const COMMAND_V4_SWAP = 0x10;
const ACTION_SWAP_EXACT_IN_SINGLE = 0x06;
const ACTION_SETTLE_ALL = 0x0c;
const ACTION_TAKE_ALL = 0x0f;

const poolKeyTuple = {
  type: 'tuple',
  components: [
    { name: 'currency0', type: 'address' },
    { name: 'currency1', type: 'address' },
    { name: 'fee', type: 'uint24' },
    { name: 'tickSpacing', type: 'int24' },
    { name: 'hooks', type: 'address' },
  ],
} as const;

/**
 * Calldata for an exact-input swap on one KrakINK pool via Universal Router `execute`.
 * The router pulls `amountIn` of the input currency through Permit2, so the trader needs
 * ERC20.approve(Permit2) and Permit2.approve(router) first.
 */
export function encodeExactInSingle(args: {
  key: PoolKey;
  zeroForOne: boolean;
  amountIn: bigint;
  minAmountOut: bigint;
  deadline: bigint;
}): { commands: Hex; inputs: Hex[]; deadline: bigint } {
  const { key, zeroForOne, amountIn, minAmountOut } = args;
  const actions = encodePacked(
    ['uint8', 'uint8', 'uint8'],
    [ACTION_SWAP_EXACT_IN_SINGLE, ACTION_SETTLE_ALL, ACTION_TAKE_ALL],
  );
  const swapParams = encodeAbiParameters(
    [
      {
        type: 'tuple',
        components: [
          { name: 'poolKey', ...poolKeyTuple },
          { name: 'zeroForOne', type: 'bool' },
          { name: 'amountIn', type: 'uint128' },
          { name: 'amountOutMinimum', type: 'uint128' },
          { name: 'minHopPriceX36', type: 'uint256' },
          { name: 'hookData', type: 'bytes' },
        ],
      },
    ],
    [{ poolKey: key, zeroForOne, amountIn, amountOutMinimum: minAmountOut, minHopPriceX36: 0n, hookData: '0x' }],
  );
  const inCurrency = zeroForOne ? key.currency0 : key.currency1;
  const outCurrency = zeroForOne ? key.currency1 : key.currency0;
  const settle = encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [inCurrency, amountIn]);
  const take = encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [outCurrency, minAmountOut]);
  const v4Input = encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes[]' }], [actions, [swapParams, settle, take]]);
  return { commands: encodePacked(['uint8'], [COMMAND_V4_SWAP]), inputs: [v4Input], deadline: args.deadline };
}
