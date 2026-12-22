// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {SqrtPriceMath} from "v4-core/src/libraries/SqrtPriceMath.sol";
import {FixedPoint96} from "v4-core/src/libraries/FixedPoint96.sol";
import {IKrakFactory} from "./interfaces/IKrakFactory.sol";
import {IKrakV4Migrator} from "./interfaces/IKrakV4Migrator.sol";
import {KrakV4Hook} from "./KrakV4Hook.sol";

/// @title KrakV4Migrator
/// @notice At graduation, creates the TOKEN/USDC Uniswap v4 pool (with KrakV4Hook), puts ALL migration tokens and
///         quote into one full-range position, and keeps that position forever. The contract has no function
///         that removes liquidity, so the LP is locked permanently on-chain (SPEC invariant 3).
/// @dev Pool: LP fee 0 (the 3/3 hook tax is the only fee), tick spacing 200, full range. Opening price =
///      quote / tokens handed over, i.e. the curve's last price plus the utility LP boost. Rounding leftovers
///      (a few units) go to the treasury (quote) or a burn address (tokens).
contract KrakV4Migrator is IKrakV4Migrator, IUnlockCallback {
    using SafeERC20 for IERC20;
    using PoolIdLibrary for PoolKey;

    uint24 public constant LP_FEE = 0;
    int24 public constant TICK_SPACING = 200;
    int24 public constant TICK_LOWER = -887200; // TickMath.MIN_TICK rounded to the spacing
    int24 public constant TICK_UPPER = 887200; // TickMath.MAX_TICK rounded to the spacing
    address public constant BURN = 0x000000000000000000000000000000000000dEaD;

    IPoolManager public immutable poolManager;
    IERC20 public immutable quoteAsset;
    address public immutable deployer;

    /// @notice Factory whose curves may migrate (set once).
    IKrakFactory public factory;
    /// @notice Hook every KrakINK pool uses (set once).
    KrakV4Hook public hook;

    error NotDeployer();
    error AlreadyInitialised();
    error NotYourCurve();
    error NotPoolManager();
    error PriceOutOfRange();

    constructor(IPoolManager pm, IERC20 quote) {
        poolManager = pm;
        quoteAsset = quote;
        deployer = msg.sender;
    }

    /// @notice One-time wiring (the factory and hook addresses depend on this contract's address).
    function initialize(IKrakFactory factory_, KrakV4Hook hook_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (address(factory) != address(0)) revert AlreadyInitialised();
        factory = factory_;
        hook = hook_;
    }

    /// @notice The pool key a token gets at graduation.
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

    /// @inheritdoc IKrakV4Migrator
    /// @dev Only the factory's curve for `token`, after it has transferred both amounts here.
    function migrate(IERC20 token, uint256 quoteAmount, uint256 tokenAmount)
        external
        returns (bytes32 poolId, uint128 liquidity)
    {
        if (!factory.isCurve(msg.sender) || factory.curveOf(address(token)) != msg.sender) {
            revert NotYourCurve();
        }

        PoolKey memory key = poolKeyFor(address(token));
        bool quoteIs0 = Currency.unwrap(key.currency0) == address(quoteAsset);
        (uint256 amount0, uint256 amount1) = quoteIs0 ? (quoteAmount, tokenAmount) : (tokenAmount, quoteAmount);

        uint160 sqrtPriceX96 = _sqrtPrice(amount0, amount1);
        liquidity = _liquidityFor(sqrtPriceX96, amount0, amount1);

        hook.registerPool(key, address(token), msg.sender);
        poolManager.initialize(key, sqrtPriceX96);
        poolManager.unlock(abi.encode(key, liquidity));

        uint256 leftQuote = quoteAsset.balanceOf(address(this));
        uint256 leftTokens = token.balanceOf(address(this));
        if (leftQuote != 0) quoteAsset.safeTransfer(factory.treasury(), leftQuote);
        if (leftTokens != 0) token.safeTransfer(BURN, leftTokens);

        poolId = PoolId.unwrap(key.toId());
        emit PoolMigrated(
            address(token), poolId, sqrtPriceX96, liquidity, quoteAmount - leftQuote, tokenAmount - leftTokens
        );
    }

    /// @inheritdoc IUnlockCallback
    /// @dev Adds the full-range position and pays for it. Only reachable from migrate(): the PoolManager only
    ///      calls back whoever called unlock, and there is no code path that removes liquidity.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        (PoolKey memory key, uint128 liquidity) = abi.decode(data, (PoolKey, uint128));
        (BalanceDelta delta,) = poolManager.modifyLiquidity(
            key,
            IPoolManager.ModifyLiquidityParams({
                tickLower: TICK_LOWER,
                tickUpper: TICK_UPPER,
                liquidityDelta: int256(uint256(liquidity)),
                salt: bytes32(0)
            }),
            ""
        );
        _pay(key.currency0, delta.amount0());
        _pay(key.currency1, delta.amount1());
        return "";
    }

    function _pay(Currency currency, int128 amount) internal {
        if (amount >= 0) return;
        poolManager.sync(currency);
        IERC20(Currency.unwrap(currency)).safeTransfer(address(poolManager), uint256(uint128(-amount)));
        poolManager.settle();
    }

    /// @dev sqrt(amount1 / amount0) in Q64.96.
    function _sqrtPrice(uint256 amount0, uint256 amount1) internal pure returns (uint160 sqrtPriceX96) {
        uint256 ratioX192 = FullMath.mulDiv(amount1, 1 << 192, amount0);
        uint256 s = Math.sqrt(ratioX192);
        if (s < TickMath.MIN_SQRT_PRICE || s >= TickMath.MAX_SQRT_PRICE) revert PriceOutOfRange();
        sqrtPriceX96 = uint160(s);
    }

    /// @dev Largest full-range liquidity whose (rounded-up) cost fits both amounts.
    function _liquidityFor(uint160 sqrtP, uint256 amount0, uint256 amount1) internal pure returns (uint128 l) {
        uint160 sqrtA = TickMath.getSqrtPriceAtTick(TICK_LOWER);
        uint160 sqrtB = TickMath.getSqrtPriceAtTick(TICK_UPPER);
        uint256 l0 = FullMath.mulDiv(amount0, FullMath.mulDiv(sqrtP, sqrtB, FixedPoint96.Q96), sqrtB - sqrtP);
        uint256 l1 = FullMath.mulDiv(amount1, FixedPoint96.Q96, sqrtP - sqrtA);
        uint256 lu = l0 < l1 ? l0 : l1;
        if (lu > type(uint128).max) lu = type(uint128).max;
        l = uint128(lu);
        while (
            SqrtPriceMath.getAmount0Delta(sqrtP, sqrtB, l, true) > amount0
                || SqrtPriceMath.getAmount1Delta(sqrtA, sqrtP, l, true) > amount1
        ) {
            l -= l / 1e9 + 1;
        }
    }
}
