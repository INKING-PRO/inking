// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ITydroPool} from "../src/interfaces/ITydroPool.sol";
import {KrakBase} from "./utils/KrakBase.sol";
import {KrakCurve} from "../src/KrakCurve.sol";
import {KrakToken} from "../src/KrakToken.sol";
import {KrakFactory} from "../src/KrakFactory.sol";
import {KrakYieldAdapter} from "../src/KrakYieldAdapter.sol";

/// @notice Background yield against the Tydro mock: the 10% buffer, harvest split, and every failure mode
///         in SPEC section 12 (liquidity crunch, paused reserve, supply cap, emergency exit).
contract KrakYieldTest is KrakBase {
    KrakToken token;
    KrakCurve curve;

    function setUp() public override {
        super.setUp();
        (token, curve) = _launch(creator, 0);
    }

    function _local() internal view returns (uint256) {
        return usdc.balanceOf(address(curve));
    }

    function test_buyParksEverythingAboveTheBuffer() public {
        _buy(curve, alice, 10_000 * USDC);
        uint256 owed = _liabilities(curve);
        assertEq(owed, 10_000 * USDC);
        assertEq(_local(), owed / 10, "10% buffer stays in the curve");
        assertEq(aUsdc.balanceOf(address(curve)), owed - owed / 10);
        assertEq(curve.totalAssets(), owed);
    }

    function test_smallInflowStaysLocal() public {
        _buy(curve, alice, 50 * USDC); // excess below rebalanceMin (100 USDC)
        assertEq(_local(), 50 * USDC);
        assertEq(aUsdc.balanceOf(address(curve)), 0);
    }

    function test_bigSellPullsFromTydro() public {
        uint256 bought = _buy(curve, alice, 10_000 * USDC);
        uint256 out = _sell(curve, token, alice, bought);
        assertEq(out, 9_700 * USDC - 291 * USDC);
        assertEq(curve.principal(), 0);
        assertGe(curve.totalAssets(), _liabilities(curve));
    }

    function test_harvestSplits70_20_10() public {
        _buy(curve, alice, 10_000 * USDC);
        // Interest arrives in Tydro: the curve is the only supplier, so it all accrues to the curve.
        usdc.mint(address(this), 1_000 * USDC);
        usdc.approve(address(tydro), 1_000 * USDC);
        tydro.accrueYield(address(usdc), 1_000 * USDC);

        uint256 creatorBefore = curve.creatorFees();
        uint256 protocolBefore = curve.protocolFees();
        uint256 utilityBefore = curve.utilityReserve();
        uint256 y = curve.harvestYield();

        assertApproxEqAbs(y, 1_000 * USDC, 2);
        assertEq(curve.creatorFees() - creatorBefore, y * 2_000 / 10_000);
        assertEq(curve.protocolFees() - protocolBefore, y * 1_000 / 10_000);
        assertEq(curve.utilityReserve() - utilityBefore, y - y * 2_000 / 10_000 - y * 1_000 / 10_000);
        assertEq(curve.harvestYield(), 0, "nothing left to harvest");
    }

    function test_liquidityCrunchBlocksBigSellButNotSmallOnes() public {
        uint256 bought = _buy(curve, alice, 10_000 * USDC);
        tydro.simulateBorrow(address(usdc), tydro.availableLiquidity(address(usdc)), address(0xB0B));

        vm.startPrank(alice);
        token.approve(address(curve), bought);
        vm.expectPartialRevert(KrakYieldAdapter.LiquidityUnavailable.selector);
        curve.sell(bought, 0);
        vm.stopPrank();

        // The 1,000 USDC buffer still serves small exits.
        uint256 out = _sell(curve, token, alice, bought / 20);
        assertGt(out, 0);
    }

    function test_pausedTydroNeverBlocksBuys() public {
        tydro.setReservePaused(address(usdc), true);
        usdc.mint(alice, 10_000 * USDC);
        vm.startPrank(alice);
        usdc.approve(address(curve), 10_000 * USDC);
        vm.expectEmit(address(curve));
        emit KrakYieldAdapter.YieldSupplyFailed(9_000 * USDC);
        curve.buy(10_000 * USDC, 0);
        vm.stopPrank();
        assertEq(_local(), 10_000 * USDC);
        assertEq(usdc.allowance(address(curve), address(tydro)), 0);
    }

    function test_fullSupplyCapNeverBlocksBuys() public {
        tydro.setSupplyCap(address(usdc), 1);
        _buy(curve, alice, 10_000 * USDC);
        assertEq(_local(), 10_000 * USDC);
    }

    function test_globalYieldPauseStopsDeposits() public {
        vm.prank(admin);
        factory.setYieldPaused(true);
        _buy(curve, alice, 10_000 * USDC);
        assertEq(aUsdc.balanceOf(address(curve)), 0);
    }

    function test_emergencyExitPullsEverythingBack() public {
        _buy(curve, alice, 10_000 * USDC);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        factory.emergencyExitYield(address(curve));

        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(KrakFactory.NotACurve.selector, alice));
        factory.emergencyExitYield(alice);

        vm.prank(alice);
        vm.expectRevert(KrakCurve.OnlyFactory.selector);
        curve.emergencyExitYield();

        vm.prank(admin);
        factory.emergencyExitYield(address(curve));
        assertEq(aUsdc.balanceOf(address(curve)), 0);
        assertEq(_local(), 10_000 * USDC);
        assertFalse(curve.yieldActive());

        _buy(curve, bob, 5_000 * USDC);
        assertEq(aUsdc.balanceOf(address(curve)), 0, "no new deposits after exit");
    }

    function test_emergencyExitRetriesWhenTydroIsPaused() public {
        _buy(curve, alice, 10_000 * USDC);
        tydro.setReservePaused(address(usdc), true);

        vm.prank(admin);
        assertEq(factory.emergencyExitYield(address(curve)), 0);
        assertFalse(curve.yieldActive());
        assertEq(aUsdc.balanceOf(address(curve)), 9_000 * USDC, "deposit kept, call can be repeated");

        tydro.setReservePaused(address(usdc), false);
        vm.prank(admin);
        assertEq(factory.emergencyExitYield(address(curve)), 9_000 * USDC);
        assertEq(_local(), 10_000 * USDC);
    }

    function test_noPoolMeansNoYield() public {
        vm.prank(admin);
        factory.setTydroPool(ITydroPool(address(0)));
        (, KrakCurve c2) = _launch(bob, 0);
        assertFalse(c2.yieldActive());
        _buy(c2, alice, 10_000 * USDC);
        assertEq(usdc.balanceOf(address(c2)), 10_000 * USDC);
    }

    function test_creatorClaimPullsFromTydroWhenNeeded() public {
        uint256 bought = _buy(curve, alice, 10_000 * USDC); // 1,000 local, 9,000 in Tydro
        _sell(curve, token, alice, bought / 16); // ~890 out of the buffer, no Tydro call
        uint256 owed = curve.creatorFees();
        assertLt(_local(), owed, "buffer alone cannot pay the creator now");
        uint256 depositBefore = aUsdc.balanceOf(address(curve));

        vm.prank(creator);
        assertEq(curve.claimCreatorFees(), owed);
        assertEq(usdc.balanceOf(creator), owed);
        assertLt(aUsdc.balanceOf(address(curve)), depositBefore, "pulled from Tydro");
        assertGe(curve.totalAssets(), _liabilities(curve));
    }

    /// @notice Regression for the first Fase 1 invariant run: harvest, then claims that withdraw from Tydro at a
    ///         non-round index, left assets 1 unit below the liabilities. Every step must now stay covered.
    function test_regression_roundingDustNeverUncoversLiabilities() public {
        uint256 bought = _buy(curve, alice, 10_000 * USDC);
        _buy(curve, bob, 4_321_123_457);
        _checkCovered();
        usdc.mint(address(this), 123_456_789);
        usdc.approve(address(tydro), 123_456_789);
        tydro.accrueYield(address(usdc), 123_456_789); // odd liquidity index from here on
        curve.harvestYield();
        _checkCovered();
        _sell(curve, token, alice, bought * 48 / 100);
        _checkCovered();
        curve.claimProtocolFees();
        _checkCovered();
        vm.prank(creator);
        curve.claimCreatorFees();
        _checkCovered();
        _sell(curve, token, bob, token.balanceOf(bob));
        _sell(curve, token, alice, token.balanceOf(alice));
        _checkCovered();
        assertEq(curve.principal(), 0);
    }

    function _checkCovered() internal view {
        assertGe(curve.totalAssets(), _liabilities(curve), "assets cover every liability");
    }

    function test_creatorClaimAfterGraduation() public {
        _buy(curve, alice, 100_000 * USDC);
        uint256 owed = curve.creatorFees();
        vm.prank(creator);
        assertEq(curve.claimCreatorFees(), owed);
        assertEq(usdc.balanceOf(creator), owed);
    }
}
