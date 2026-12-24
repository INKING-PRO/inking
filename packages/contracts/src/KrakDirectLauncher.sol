// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IUnlockCallback} from "v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {FixedPoint96} from "v4-core/src/libraries/FixedPoint96.sol";
import {SqrtPriceMath} from "v4-core/src/libraries/SqrtPriceMath.sol";
import {IKrakFactory} from "./interfaces/IKrakFactory.sol";
import {KrakFactory} from "./KrakFactory.sol";
import {KrakToken} from "./KrakToken.sol";
import {KrakV4Hook} from "./KrakV4Hook.sol";

/// @title KrakDirectLauncher
/// @notice "Direct" launches: the coin goes straight into a TOKEN/USDC Uniswap v4 pool with the KrakINK hook,
///         no bonding curve. The whole 1,000,000,000 supply becomes one single-sided position that starts at the
///         chosen market cap and is locked forever (this contract has no way to remove liquidity). The hook
///         takes the same 3% in USDC on every swap (1.5% creator / 1.0% protocol / 0.5% stakers), and the coin
///         can be staked from the first block.
/// @dev Single-sided position: if the token is currency0 the range is [start, max] and the pool opens at its
///      lower edge (all token0); if the token is currency1 the range is [min, start] and the pool opens at its
///      upper edge (all token1). Either way it behaves like x*y=k with a virtual USDC reserve equal to the
///      starting market cap. The start price is rounded down to the tick spacing (at most ~2% off the tier).
contract KrakDirectLauncher is IUnlockCallback, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;
    using PoolIdLibrary for PoolKey;

    uint24 public constant LP_FEE = 0;
    int24 public constant TICK_SPACING = 200;
    int24 public constant TICK_LOWER = -887200; // TickMath.MIN_TICK rounded to the spacing
    int24 public constant TICK_UPPER = 887200; // TickMath.MAX_TICK rounded to the spacing
    address public constant BURN = 0x000000000000000000000000000000000000dEaD;
    /// @notice Same 5% cap as a curve launch's first buy.
    uint256 public constant MAX_DEV_BUY_TOKENS = 50_000_000e18;
    /// @notice Number of starting market cap choices.
    uint8 public constant TIERS = 3;

    IPoolManager public immutable poolManager;
    IERC20 public immutable quoteAsset;
    KrakFactory public immutable factory;
    address public immutable deployer;
    uint256 internal immutable quoteUnit;

    /// @notice The KrakV4Hook (set once; its address depends on this contract's address).
    KrakV4Hook public hook;

    /// @notice Who receives the 1.5% creator tax of each Direct coin.
    mapping(address token => address) public creatorOf;
    /// @notice True for every coin launched here.
    mapping(address token => bool) public isDirect;
    uint256 public launchCount;

    event DirectLaunched(
        address indexed token,
        address indexed creator,
        bytes32 indexed poolId,
        string name,
        string symbol,
        string metadataURI,
        uint256 startMarketCap,
        uint256 initialBuyAmount,
        uint256 timestamp
    );
    event CreatorChanged(address indexed token, address indexed previous, address indexed next);

    error NotDeployer();
    error AlreadyInitialised();
    error NotInitialised();
    error NotPoolManager();
    error BadTier(uint8 tier);
    error OnlyCreator();
    error ZeroAddress();

    enum Action {
        ADD,
        BUY
    }

    constructor(IPoolManager pm, IERC20 quote, KrakFactory factory_) {
        if (address(pm) == address(0) || address(quote) == address(0) || address(factory_) == address(0)) {
            revert ZeroAddress();
        }
        poolManager = pm;
        quoteAsset = quote;
        factory = factory_;
        deployer = msg.sender;
        quoteUnit = factory_.quoteUnit();
    }

    /// @notice One-time wiring: the hook is deployed after this contract.
    function initialize(KrakV4Hook hook_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (address(hook) != address(0)) revert AlreadyInitialised();
        if (address(hook_) == address(0)) revert ZeroAddress();
        hook = hook_;
    }

    /// @notice Starting market cap of `tier` in quote units: 0 = 3,000, 1 = 5,000 (the default), 2 = 10,000.
    /// @dev Version 2 (2026-12-24). The first Direct launcher on Ink mainnet offered 10,000 / 15,000 / 25,000; its coins
    ///      keep trading through its own hook and staking contract.
    function startMarketCap(uint8 tier) public view returns (uint256) {
        if (tier == 0) return 3_000 * quoteUnit;
        if (tier == 1) return 5_000 * quoteUnit;
        if (tier == 2) return 10_000 * quoteUnit;
        revert BadTier(tier);
    }

    /// @notice The pool key a Direct coin gets (same shape as a graduated curve's pool).
    function poolKeyFor(address token) public view returns (PoolKey memory key) {
        address q = address(quoteAsset);
        (address c0, address c1) = token < q ? (token, q) : (q, token);
        key = PoolKey({
            currency0: Currency.wrap(c0),
            currency1: Currency.wrap(c1),
            fee: LP_FEE,
            tickSpacing: TICK_SPACING,
            hooks: IHooks(address(hook))
        });
    }

    /// @notice Launches a coin straight into its locked Uniswap v4 pool; the caller becomes the creator.
    /// @param p Name, ticker, metadata link and an optional first buy in USDC (capped at 5% of the supply).
    /// @param tier Starting market cap choice (see startMarketCap).
    function launchDirect(IKrakFactory.LaunchParams calldata p, uint8 tier)
        external
        nonReentrant
        returns (address token, bytes32 poolId)
    {
        if (address(hook) == address(0)) revert NotInitialised();
        uint256 nameLen = bytes(p.name).length;
        uint256 symbolLen = bytes(p.symbol).length;
        if (nameLen == 0 || nameLen > factory.MAX_NAME_BYTES()) revert KrakFactory.BadName();
        if (symbolLen == 0 || symbolLen > factory.MAX_SYMBOL_BYTES()) revert KrakFactory.BadSymbol();
        if (bytes(p.metadataURI).length > factory.MAX_URI_BYTES()) revert KrakFactory.BadURI();
        uint256 mcap = startMarketCap(tier);

        uint256 fee = factory.launchFee();
        if (fee != 0) quoteAsset.safeTransferFrom(msg.sender, factory.treasury(), fee);

        token = address(new KrakToken(p.name, p.symbol, p.metadataURI, address(this)));
        creatorOf[token] = msg.sender;
        isDirect[token] = true;
        unchecked {
            ++launchCount;
        }

        PoolKey memory key = poolKeyFor(token);
        bool tokenIs0 = Currency.unwrap(key.currency0) == token;
        (int24 tickLower, int24 tickUpper, uint160 sqrtStart) = _range(mcap, tokenIs0);
        uint128 liquidity = _liquidityFor(tickLower, tickUpper, tokenIs0, IERC20(token).balanceOf(address(this)));

        hook.registerPool(key, token, address(this));
        poolManager.initialize(key, sqrtStart);
        poolManager.unlock(
            abi.encode(Action.ADD, key, tokenIs0, tickLower, tickUpper, liquidity, address(0), uint256(0))
        );

        // Rounding dust that did not fit the position is burned, never kept.
        uint256 dust = IERC20(token).balanceOf(address(this));
        if (dust != 0) IERC20(token).safeTransfer(BURN, dust);

        // Announced before the first buy, so indexers know the coin before they see its first trade.
        poolId = PoolId.unwrap(key.toId());
        emit DirectLaunched(
            token, msg.sender, poolId, p.name, p.symbol, p.metadataURI, mcap, p.initialBuyAmount, block.timestamp
        );

        if (p.initialBuyAmount != 0) _firstBuy(key, tokenIs0, token, p.initialBuyAmount);
    }

    /// @notice Moves the creator role (and future fee claims) of `token` to `next`. Only the current creator.
    function setCreator(address token, address next) external {
        address current = creatorOf[token];
        if (msg.sender != current) revert OnlyCreator();
        if (next == address(0)) revert ZeroAddress();
        creatorOf[token] = next;
        emit CreatorChanged(token, current, next);
    }

    /// @dev The creator's first buy, in the launch transaction (nobody can trade before it). Goes through the
    ///      pool and its hook, so it pays the same 3% as every other buy.
    function _firstBuy(PoolKey memory key, bool tokenIs0, address token, uint256 amount)
        internal
        returns (uint256 bought)
    {
        quoteAsset.safeTransferFrom(msg.sender, address(this), amount);
        uint256 before = IERC20(token).balanceOf(msg.sender);
        poolManager.unlock(abi.encode(Action.BUY, key, tokenIs0, int24(0), int24(0), uint128(0), msg.sender, amount));
        bought = IERC20(token).balanceOf(msg.sender) - before;
        if (bought > MAX_DEV_BUY_TOKENS) revert KrakFactory.DevBuyTooLarge(bought, MAX_DEV_BUY_TOKENS);
    }

    /// @inheritdoc IUnlockCallback
    /// @dev Only reachable from this contract's own unlock calls (the PoolManager only calls back the caller of
    ///      unlock). ADD places the locked position; BUY swaps the creator's USDC for tokens.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        (
            Action action,
            PoolKey memory key,
            bool tokenIs0,
            int24 tickLower,
            int24 tickUpper,
            uint128 liquidity,
            address to,
            uint256 amount
        ) = abi.decode(data, (Action, PoolKey, bool, int24, int24, uint128, address, uint256));

        if (action == Action.ADD) {
            (BalanceDelta delta,) = poolManager.modifyLiquidity(
                key,
                IPoolManager.ModifyLiquidityParams({
                    tickLower: tickLower,
                    tickUpper: tickUpper,
                    liquidityDelta: int256(uint256(liquidity)),
                    salt: bytes32(0)
                }),
                ""
            );
            _pay(key.currency0, delta.amount0());
            _pay(key.currency1, delta.amount1());
        } else {
            // Buy = quote in. zeroForOne when the quote is currency0, i.e. when the token is currency1.
            bool zeroForOne = !tokenIs0;
            BalanceDelta delta = poolManager.swap(
                key,
                IPoolManager.SwapParams({
                    zeroForOne: zeroForOne,
                    amountSpecified: -int256(amount),
                    sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
                }),
                ""
            );
            (int128 quoteDelta, int128 tokenDelta) =
                tokenIs0 ? (delta.amount1(), delta.amount0()) : (delta.amount0(), delta.amount1());
            _pay(tokenIs0 ? key.currency1 : key.currency0, quoteDelta);
            if (tokenDelta > 0) {
                poolManager.take(tokenIs0 ? key.currency0 : key.currency1, to, uint256(uint128(tokenDelta)));
            }
            // Anything the swap did not use (it cannot run out of tokens at 5% of supply) goes back.
            uint256 left = quoteAsset.balanceOf(address(this));
            if (left != 0) quoteAsset.safeTransfer(to, left);
        }
        return "";
    }

    function _pay(Currency currency, int128 amount) internal {
        if (amount >= 0) return;
        poolManager.sync(currency);
        IERC20(Currency.unwrap(currency)).safeTransfer(address(poolManager), uint256(uint128(-amount)));
        poolManager.settle();
    }

    /// @dev Range and opening price for a single-sided token position starting at `mcap` for the whole supply.
    function _range(uint256 mcap, bool tokenIs0)
        internal
        pure
        returns (int24 tickLower, int24 tickUpper, uint160 sqrtStart)
    {
        uint256 supply = 1_000_000_000e18;
        // Raw price is currency1 per currency0: quote per token when the token is currency0, else tokens per quote.
        uint256 ratioX192 = tokenIs0 ? FullMath.mulDiv(mcap, 1 << 192, supply) : FullMath.mulDiv(supply, 1 << 192, mcap);
        int24 tick = TickMath.getTickAtSqrtPrice(uint160(Math.sqrt(ratioX192)));
        // Round toward -infinity to the spacing.
        int24 edge = tick / TICK_SPACING * TICK_SPACING;
        if (tick < 0 && tick % TICK_SPACING != 0) edge -= TICK_SPACING;
        if (tokenIs0) {
            (tickLower, tickUpper) = (edge, TICK_UPPER);
        } else {
            (tickLower, tickUpper) = (TICK_LOWER, edge);
        }
        sqrtStart = TickMath.getSqrtPriceAtTick(edge);
    }

    /// @dev Largest liquidity whose (rounded-up) token amount fits `amount`.
    function _liquidityFor(int24 tickLower, int24 tickUpper, bool tokenIs0, uint256 amount)
        internal
        pure
        returns (uint128 l)
    {
        uint160 sqrtA = TickMath.getSqrtPriceAtTick(tickLower);
        uint160 sqrtB = TickMath.getSqrtPriceAtTick(tickUpper);
        uint256 lu = tokenIs0
            ? FullMath.mulDiv(amount, FullMath.mulDiv(sqrtA, sqrtB, FixedPoint96.Q96), sqrtB - sqrtA)
            : FullMath.mulDiv(amount, FixedPoint96.Q96, sqrtB - sqrtA);
        if (lu > type(uint128).max) lu = type(uint128).max;
        l = uint128(lu);
        while (
            (tokenIs0
                        ? SqrtPriceMath.getAmount0Delta(sqrtA, sqrtB, l, true)
                        : SqrtPriceMath.getAmount1Delta(sqrtA, sqrtB, l, true)) > amount
        ) {
            --l;
        }
    }
}
