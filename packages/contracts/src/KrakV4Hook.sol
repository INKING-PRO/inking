// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary, toBeforeSwapDelta} from "v4-core/src/types/BeforeSwapDelta.sol";
import {KrakTax} from "./libraries/KrakTax.sol";
import {IKrakFactory} from "./interfaces/IKrakFactory.sol";
import {IKrakFlexStake} from "./interfaces/IKrakV4Migrator.sol";

interface IKrakCurveCreator {
    function creator() external view returns (address);
}

interface IKrakDirectCreator {
    function creatorOf(address token) external view returns (address);
}

/// @title KrakV4Hook
/// @notice Uniswap v4 hook on every graduated KrakINK pool: 3% tax on every buy and sell, always taken in the
///         quote asset (USDC), split 1.5% creator / 1.0% protocol / 0.5% flexible stakers. The token itself has
///         no transfer tax and the hook never sells tokens, so there is no artificial chart dump.
/// @dev How the tax is taken (v4 return deltas):
///      - quote is the specified side (exact-in buy, exact-out sell): beforeSwap returns +tax on the specified
///        currency, so the pool swaps `amount - tax` (buy) or pays out `net + tax` (sell);
///      - quote is the unspecified side (exact-out buy, exact-in sell): afterSwap returns +tax on it, so the
///        buyer pays tax on top / the seller receives `out - tax`.
///      The tax is minted to the hook as ERC-6909 claims inside the PoolManager (no token transfer during the
///      swap, so a swap can never fail on the tax) and redeemed when the creator, the protocol or a staker
///      claims. Only the migrator (graduated curves) and the Direct launcher (coins launched straight into a
///      pool) can create pools with this hook.
contract KrakV4Hook is IHooks, IUnlockCallback {
    using PoolIdLibrary for PoolKey;

    struct PoolInfo {
        address token;
        address curve;
        bool quoteIs0;
    }

    IPoolManager public immutable poolManager;
    IERC20 public immutable quoteAsset;
    IKrakFlexStake public immutable stake;
    address public immutable migrator;
    /// @notice KrakDirectLauncher: the other contract allowed to create pools (its coins have no curve).
    address public immutable directLauncher;
    IKrakFactory public immutable factory;

    mapping(PoolId => PoolInfo) internal _pools;
    /// @notice Pool of each graduated token.
    mapping(address token => PoolId) public poolOf;
    /// @notice Unclaimed 1.5% creator tax per token.
    mapping(address token => uint256) public creatorFees;
    /// @notice Unclaimed 1.0% protocol tax (all pools).
    uint256 public protocolFees;
    /// @notice Staker share booked to the staking contract and not yet paid out.
    uint256 public stakerReserve;

    event PoolRegistered(address indexed token, PoolId indexed poolId, address curve);
    /// @notice One per swap on a KrakINK pool. Amounts are the pool side of the swap (before the trader's tax);
    ///         the trader paid `quoteAmount + tax` on a buy and received `quoteAmount - tax` on a sell.
    ///         `sender` is the router; the trader is the transaction's sender.
    event Swapped(
        address indexed token, address indexed sender, bool isBuy, uint256 quoteAmount, uint256 tokenAmount, uint256 tax
    );
    event CreatorFeesClaimed(address indexed token, address indexed creator, uint256 amount);
    event ProtocolFeesClaimed(address indexed treasury, uint256 amount);

    error NotPoolManager();
    error NotMigrator();
    error NotStake();
    error OnlyCreator();
    error NotRegistered();
    error BadPoolKey();
    error HookNotImplemented();

    modifier onlyPoolManager() {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        _;
    }

    /// @dev Must be deployed at an address whose low 14 bits match getHookPermissions() (CREATE2 salt mining).
    constructor(
        IPoolManager pm,
        IERC20 quote,
        IKrakFlexStake stake_,
        address migrator_,
        IKrakFactory factory_,
        address directLauncher_
    ) {
        poolManager = pm;
        quoteAsset = quote;
        stake = stake_;
        migrator = migrator_;
        factory = factory_;
        directLauncher = directLauncher_;
        Hooks.validateHookPermissions(IHooks(address(this)), getHookPermissions());
    }

    /// @notice Hook flags: beforeInitialize, beforeSwap, afterSwap and both swap return deltas.
    function getHookPermissions() public pure returns (Hooks.Permissions memory p) {
        p.beforeInitialize = true;
        p.beforeSwap = true;
        p.afterSwap = true;
        p.beforeSwapReturnDelta = true;
        p.afterSwapReturnDelta = true;
    }

    /// @notice Registers a token's pool, right before it is initialised. Only the migrator (for a graduating
    ///         curve, `curve` = that curve) or the Direct launcher (`curve` = the launcher itself).
    function registerPool(PoolKey calldata key, address token, address curve) external {
        if (msg.sender != migrator && msg.sender != directLauncher) revert NotMigrator();
        address q = address(quoteAsset);
        address c0 = Currency.unwrap(key.currency0);
        address c1 = Currency.unwrap(key.currency1);
        if (address(key.hooks) != address(this) || !((c0 == q && c1 == token) || (c0 == token && c1 == q))) {
            revert BadPoolKey();
        }
        PoolId id = key.toId();
        _pools[id] = PoolInfo({token: token, curve: curve, quoteIs0: c0 == q});
        poolOf[token] = id;
        emit PoolRegistered(token, id, curve);
    }

    /// @notice Pool details (token, curve, whether the quote is currency0).
    function poolInfo(PoolId id) external view returns (PoolInfo memory) {
        return _pools[id];
    }

    // ------------------------------------------------------------------ hook callbacks

    /// @inheritdoc IHooks
    function beforeInitialize(address sender, PoolKey calldata key, uint160)
        external
        view
        onlyPoolManager
        returns (bytes4)
    {
        if (sender != migrator && sender != directLauncher) revert NotMigrator();
        if (_pools[key.toId()].token == address(0)) revert NotRegistered();
        return IHooks.beforeInitialize.selector;
    }

    /// @inheritdoc IHooks
    function beforeSwap(address, PoolKey calldata key, IPoolManager.SwapParams calldata params, bytes calldata)
        external
        onlyPoolManager
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        PoolInfo memory info = _pools[key.toId()];
        bool exactIn = params.amountSpecified < 0;
        if ((exactIn == params.zeroForOne) != info.quoteIs0) {
            return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0);
        }
        // Quote is the specified side: exact-in buy (pays `amount`) or exact-out sell (receives `amount` net).
        uint256 amount = exactIn ? uint256(-params.amountSpecified) : uint256(params.amountSpecified);
        uint256 tax = exactIn ? KrakTax.taxOf(amount) : KrakTax.taxOnNet(amount);
        _collect(info.token, tax);
        return (IHooks.beforeSwap.selector, toBeforeSwapDelta(_i128(tax), 0), 0);
    }

    /// @inheritdoc IHooks
    function afterSwap(
        address sender,
        PoolKey calldata key,
        IPoolManager.SwapParams calldata params,
        BalanceDelta delta,
        bytes calldata
    ) external onlyPoolManager returns (bytes4, int128 hookDelta) {
        PoolInfo memory info = _pools[key.toId()];
        bool exactIn = params.amountSpecified < 0;
        int128 q = info.quoteIs0 ? delta.amount0() : delta.amount1();
        int128 t = info.quoteIs0 ? delta.amount1() : delta.amount0();
        uint256 tax;
        if ((exactIn == params.zeroForOne) == info.quoteIs0) {
            // Quote was the specified side: the tax was already taken in beforeSwap; same formula for the event.
            uint256 amount = exactIn ? uint256(-params.amountSpecified) : uint256(params.amountSpecified);
            tax = exactIn ? KrakTax.taxOf(amount) : KrakTax.taxOnNet(amount);
        } else if (exactIn ? q > 0 : q < 0) {
            // Quote is the unspecified side: exact-in sell (quote out) or exact-out buy (quote in).
            tax = exactIn ? KrakTax.taxOf(_abs(q)) : KrakTax.taxOnNet(_abs(q));
            _collect(info.token, tax);
            hookDelta = _i128(tax);
        }
        emit Swapped(info.token, sender, params.zeroForOne == info.quoteIs0, _abs(q), _abs(t), tax);
        return (IHooks.afterSwap.selector, hookDelta);
    }

    function _abs(int128 x) internal pure returns (uint256) {
        return x < 0 ? uint256(-int256(x)) : uint256(int256(x));
    }

    /// @dev Mints the tax to the hook as ERC-6909 claims (balanced by the +tax hook delta) and books the split.
    function _collect(address token, uint256 tax) internal {
        if (tax == 0) return;
        (uint256 c, uint256 p, uint256 u) = KrakTax.split(tax);
        creatorFees[token] += c;
        protocolFees += p;
        stakerReserve += u;
        poolManager.mint(address(this), Currency.wrap(address(quoteAsset)).toId(), tax);
        if (u != 0) stake.notifyReward(token, u);
    }

    function _i128(uint256 x) internal pure returns (int128) {
        return SafeCast.toInt128(SafeCast.toInt256(x));
    }

    // ------------------------------------------------------------------ payouts

    /// @notice Pays `token`'s accrued creator tax to the curve's current creator. Only that creator.
    function claimCreatorFees(address token) external returns (uint256 amount) {
        address source = _pools[poolOf[token]].curve;
        if (source == address(0)) revert NotRegistered();
        address creator = source == directLauncher
            ? IKrakDirectCreator(source).creatorOf(token)
            : IKrakCurveCreator(source).creator();
        if (msg.sender != creator) revert OnlyCreator();
        amount = creatorFees[token];
        if (amount == 0) return 0;
        creatorFees[token] = 0;
        _payout(creator, amount);
        emit CreatorFeesClaimed(token, creator, amount);
    }

    /// @notice Pays accrued protocol tax to the factory treasury. Anyone can trigger it.
    function claimProtocolFees() external returns (uint256 amount) {
        amount = protocolFees;
        if (amount == 0) return 0;
        protocolFees = 0;
        address to = factory.treasury();
        _payout(to, amount);
        emit ProtocolFeesClaimed(to, amount);
    }

    /// @notice Pays a staker's reward. Only the staking contract, which keeps the per-staker accounting.
    /// @dev Per-staker rounding can ask for a unit or two more than was booked overall; the payout is capped at
    ///      the booked reserve so the last claim never fails (it may lose that dust).
    function payStakerReward(address to, uint256 amount) external returns (uint256 paid) {
        if (msg.sender != address(stake)) revert NotStake();
        paid = amount < stakerReserve ? amount : stakerReserve;
        if (paid == 0) return 0;
        stakerReserve -= paid;
        _payout(to, paid);
    }

    function _payout(address to, uint256 amount) internal {
        poolManager.unlock(abi.encode(to, amount));
    }

    /// @inheritdoc IUnlockCallback
    /// @dev Burns the hook's ERC-6909 claims and takes the quote out to `to`. Only reachable via _payout, since
    ///      the PoolManager only calls back whoever called unlock.
    function unlockCallback(bytes calldata data) external onlyPoolManager returns (bytes memory) {
        (address to, uint256 amount) = abi.decode(data, (address, uint256));
        Currency q = Currency.wrap(address(quoteAsset));
        poolManager.burn(address(this), q.toId(), amount);
        poolManager.take(q, to, amount);
        return "";
    }

    // ------------------------------------------------------------------ unused hook points

    function afterInitialize(address, PoolKey calldata, uint160, int24) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function beforeAddLiquidity(address, PoolKey calldata, IPoolManager.ModifyLiquidityParams calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterAddLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function beforeRemoveLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        bytes calldata
    ) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function afterRemoveLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function afterDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        revert HookNotImplemented();
    }
}
