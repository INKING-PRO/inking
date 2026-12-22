// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {Position} from "v4-core/src/libraries/Position.sol";
import {KrakBase} from "../utils/KrakBase.sol";
import {MockUSDC} from "../../src/mocks/MockUSDC.sol";
import {KrakCurve} from "../../src/KrakCurve.sol";
import {KrakToken} from "../../src/KrakToken.sol";
import {KrakV4Hook} from "../../src/KrakV4Hook.sol";
import {KrakV4Migrator} from "../../src/KrakV4Migrator.sol";
import {KrakFlexStake} from "../../src/KrakFlexStake.sol";
import {KrakTax} from "../../src/libraries/KrakTax.sol";

/// @notice Random swaps (all four shapes), stakes, unstakes and claims on a graduated pool.
contract KrakV4Handler is Test {
    using PoolIdLibrary for PoolKey;

    MockUSDC public usdc;
    KrakToken public token;
    KrakCurve public curve;
    KrakV4Hook public hook;
    KrakFlexStake public stake;
    PoolSwapTest public router;
    PoolKey public key;
    bool public quoteIs0;
    address[] public actors;

    uint256 public ghostTax;
    uint256 public ghostTaxMismatches;
    uint256 public ghostSwaps;
    uint256 public ghostCreatorPaid;
    uint256 public ghostProtocolPaid;
    uint256 public ghostStakerPaid;
    uint256 public ghostUnstakeFailures;
    uint256 public ghostPositionChanges;

    constructor(
        MockUSDC usdc_,
        KrakToken token_,
        KrakCurve curve_,
        KrakV4Hook hook_,
        KrakFlexStake stake_,
        PoolSwapTest router_,
        PoolKey memory key_,
        address funder
    ) {
        usdc = usdc_;
        token = token_;
        curve = curve_;
        hook = hook_;
        stake = stake_;
        router = router_;
        key = key_;
        quoteIs0 = Currency.unwrap(key_.currency0) == address(usdc_);
        for (uint256 i; i < 4; ++i) {
            address a = makeAddr(string(abi.encodePacked("v4actor", vm.toString(i))));
            actors.push(a);
            vm.prank(funder);
            token_.transfer(a, 100_000_000e18);
            vm.startPrank(a);
            usdc_.approve(address(router_), type(uint256).max);
            token_.approve(address(router_), type(uint256).max);
            token_.approve(address(stake_), type(uint256).max);
            vm.stopPrank();
        }
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function swap(uint256 who, bool buy, bool exactIn, uint256 amount) external {
        address a = actors[who % actors.length];
        if (buy) amount = exactIn ? bound(amount, 10, 20_000e6) : bound(amount, 1e15, 20_000_000e18);
        else amount = exactIn ? bound(amount, 1e15, token.balanceOf(a) / 2 + 1e15) : bound(amount, 10, 2_000e6);
        if (buy) usdc.mint(a, exactIn ? amount : 30_000e6);
        bool zeroForOne = buy == quoteIs0;
        uint256 before = _booked();
        vm.prank(a);
        try router.swap(
            key,
            IPoolManager.SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: exactIn ? -int256(amount) : int256(amount),
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        ) returns (
            BalanceDelta d
        ) {
            uint256 t = _booked() - before;
            ghostTax += t;
            ++ghostSwaps;
            int128 q = quoteIs0 ? d.amount0() : d.amount1();
            // Independent check of the 3% from what the swapper actually paid / received.
            bool ok;
            if (buy && exactIn) ok = t == KrakTax.taxOf(uint256(uint128(-q)));
            else if (buy) ok = t == KrakTax.taxOnNet(uint256(uint128(-q)) - t);
            else if (exactIn) ok = t == KrakTax.taxOf(uint256(uint128(q)) + t);
            else ok = t == KrakTax.taxOnNet(uint256(uint128(q)));
            if (!ok) ++ghostTaxMismatches;
        } catch {}
    }

    function stakeTokens(uint256 who, uint256 amount) external {
        address a = actors[who % actors.length];
        uint256 bal = token.balanceOf(a);
        if (bal == 0) return;
        amount = bound(amount, 1, bal);
        vm.prank(a);
        stake.stake(address(token), amount);
        ++ghostPositionChanges;
    }

    function unstake(uint256 who, uint256 amount) external {
        address a = actors[who % actors.length];
        (uint256 staked,,) = stake.positions(address(token), a);
        if (staked == 0) return;
        amount = bound(amount, 1, staked);
        vm.prank(a);
        try stake.unstake(address(token), amount) {
            ++ghostPositionChanges;
        } catch {
            ++ghostUnstakeFailures;
        }
    }

    function claimStake(uint256 who) external {
        address a = actors[who % actors.length];
        vm.prank(a);
        ghostStakerPaid += stake.claim(address(token));
        ++ghostPositionChanges;
    }

    function claimCreator() external {
        vm.prank(curve.creator());
        ghostCreatorPaid += hook.claimCreatorFees(address(token));
    }

    function claimProtocol() external {
        ghostProtocolPaid += hook.claimProtocolFees();
    }

    /// @dev Everything booked in the hook (unclaimed) plus everything paid out so far.
    function _booked() internal view returns (uint256) {
        return hook.creatorFees(address(token)) + hook.protocolFees() + hook.stakerReserve() + ghostCreatorPaid
            + ghostProtocolPaid + ghostStakerPaid;
    }
}

/// @notice SPEC section 9.2 invariants 1 (tax exactness, v4 side), 3 (permanent LP lock) and 4 (unstake always
///         works), plus solvency of the hook and the staking contract.
contract KrakV4InvariantTest is KrakBase {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    KrakV4Handler handler;
    KrakToken token;
    KrakCurve curve;
    PoolKey key;
    uint128 lockedLiquidity;
    bytes32 positionId;

    function setUp() public override {
        super.setUp();
        (token, curve) = _graduate(alice);
        key = migrator.poolKeyFor(address(token));
        positionId =
            Position.calculatePositionKey(address(migrator), migrator.TICK_LOWER(), migrator.TICK_UPPER(), bytes32(0));
        lockedLiquidity = manager.getPositionLiquidity(key.toId(), positionId);
        handler = new KrakV4Handler(usdc, token, curve, hook, stake, swapRouter, key, alice);
        targetContract(address(handler));
        bytes4[] memory selectors = new bytes4[](6);
        selectors[0] = KrakV4Handler.swap.selector;
        selectors[1] = KrakV4Handler.stakeTokens.selector;
        selectors[2] = KrakV4Handler.unstake.selector;
        selectors[3] = KrakV4Handler.claimStake.selector;
        selectors[4] = KrakV4Handler.claimCreator.selector;
        selectors[5] = KrakV4Handler.claimProtocol.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: selectors}));
    }

    /// @notice The hook always holds exactly what it booked: ERC-6909 claims == creator + protocol + staker reserve.
    function invariant_hookClaimsMatchBooks() public view {
        assertEq(
            manager.balanceOf(address(hook), Currency.wrap(address(usdc)).toId()),
            hook.creatorFees(address(token)) + hook.protocolFees() + hook.stakerReserve()
        );
    }

    /// @notice Invariant 1 on v4: every swap booked exactly 3% of what the swapper paid / received.
    function invariant_everySwapTaxedExactly() public view {
        assertEq(handler.ghostTaxMismatches(), 0);
    }

    /// @notice Booked tax is conserved through claims: unclaimed + paid == everything ever booked.
    function invariant_taxFullyAccounted() public view {
        assertEq(
            hook.creatorFees(address(token)) + hook.protocolFees() + hook.stakerReserve() + handler.ghostCreatorPaid()
                + handler.ghostProtocolPaid() + handler.ghostStakerPaid(),
            handler.ghostTax()
        );
    }

    /// @notice Invariant 3: the migrated liquidity never moves.
    function invariant_liquidityLockedForever() public view {
        assertEq(manager.getPositionLiquidity(key.toId(), positionId), lockedLiquidity);
    }

    /// @notice Invariant 4: no unstake ever failed.
    function invariant_unstakeNeverFails() public view {
        assertEq(handler.ghostUnstakeFailures(), 0);
    }

    /// @notice Stakers can never be owed more than the hook holds for them (beyond per-position rounding dust).
    function invariant_stakerRewardsCovered() public view {
        uint256 owed;
        for (uint256 i; i < handler.actorCount(); ++i) owed += stake.pending(address(token), handler.actors(i));
        assertLe(owed, hook.stakerReserve() + handler.ghostPositionChanges() + handler.actorCount());
    }

    /// @notice Guard against a vacuous pass: every run must contain successful swaps.
    function afterInvariant() public view {
        assertGt(handler.ghostSwaps(), 0, "no swap succeeded in this run");
    }

    /// @notice Staked tokens are always all there.
    function invariant_stakedTokensHeld() public view {
        (uint256 total,,) = stake.pools(address(token));
        assertEq(token.balanceOf(address(stake)), total);
    }
}
