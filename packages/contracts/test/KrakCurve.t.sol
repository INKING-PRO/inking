// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {KrakBase} from "./utils/KrakBase.sol";
import {KrakCurve} from "../src/KrakCurve.sol";
import {KrakFactory} from "../src/KrakFactory.sol";
import {IKrakFactory} from "../src/interfaces/IKrakFactory.sol";
import {KrakToken} from "../src/KrakToken.sol";
import {KrakTax} from "../src/libraries/KrakTax.sol";

/// @notice Curve math, 3/3 tax, graduation and fee claims (no yield effects: see KrakYield.t.sol).
contract KrakCurveTest is KrakBase {
    KrakToken token;
    KrakCurve curve;

    uint256 constant VT = 1_074_000_000e18;
    uint256 constant VQ = 17_125 * USDC; // 50,000 * 274 / 800

    function setUp() public override {
        super.setUp();
        (token, curve) = _launch(creator, 0);
    }

    function _expectedOut(uint256 principalBefore, uint256 soldBefore, uint256 net) internal pure returns (uint256) {
        uint256 k = VQ * VT;
        return (VT - soldBefore) - Math.mulDiv(k, 1, VQ + principalBefore + net, Math.Rounding.Ceil);
    }

    function test_launchSetsUpCurve() public view {
        assertEq(token.totalSupply(), 1_000_000_000e18);
        assertEq(token.balanceOf(address(curve)), 1_000_000_000e18);
        assertEq(token.curve(), address(curve));
        assertEq(token.metadataURI(), "ipfs://meta");
        assertEq(curve.creator(), creator);
        assertEq(curve.virtualQuoteReserve(), VQ);
        assertEq(curve.graduationThreshold(), THRESHOLD);
        assertEq(address(curve.quoteAsset()), address(usdc));
        assertEq(address(curve.aToken()), address(aUsdc));
        assertTrue(curve.yieldActive());
        assertFalse(curve.graduated());
        // Start price: 17,125 / 1,074,000,000 USDC per token ≈ $0.0000159 (FDV ≈ $15.9k).
        assertEq(curve.spotPrice(), VQ * 1e18 / VT);
    }

    function test_buyPaysTaxInUsdcAndSplitsIt() public {
        uint256 out = _buy(curve, alice, 1_000 * USDC);

        assertEq(curve.creatorFees(), 15 * USDC, "1.5% creator");
        assertEq(curve.protocolFees(), 10 * USDC, "1.0% protocol");
        assertEq(curve.utilityReserve(), 5 * USDC, "0.5% utility");
        assertEq(curve.principal(), 970 * USDC, "97% buys tokens");
        assertEq(out, _expectedOut(0, 0, 970 * USDC));
        assertEq(token.balanceOf(alice), out);
        assertEq(curve.tokensSold(), out);
    }

    function test_quoteBuyMatchesBuy() public {
        (uint256 previewOut, uint256 previewTax, uint256 used) = curve.quoteBuy(2_500 * USDC);
        uint256 out = _buy(curve, alice, 2_500 * USDC);
        assertEq(out, previewOut);
        assertEq(previewTax, 75 * USDC);
        assertEq(used, 2_500 * USDC);
    }

    function test_sellPaysTaxInUsdcAndSplitsIt() public {
        uint256 bought = _buy(curve, alice, 1_000 * USDC);
        uint256 feesBefore = curve.creatorFees() + curve.protocolFees() + curve.utilityReserve();
        uint256 principalBefore = curve.principal();

        (uint256 previewOut, uint256 previewTax) = curve.quoteSell(bought / 2);
        uint256 out = _sell(curve, token, alice, bought / 2);

        assertEq(out, previewOut);
        uint256 gross = out + previewTax;
        assertEq(previewTax, KrakTax.taxOf(gross));
        assertEq(curve.principal(), principalBefore - gross);
        assertEq(curve.creatorFees() + curve.protocolFees() + curve.utilityReserve(), feesBefore + previewTax);
        assertEq(usdc.balanceOf(alice), out);
    }

    function test_soleHolderRoundTripEmptiesPrincipal() public {
        uint256 bought = _buy(curve, alice, 1_000 * USDC);
        uint256 out = _sell(curve, token, alice, bought);

        assertEq(curve.principal(), 0, "everything sold back: nothing owed");
        assertEq(curve.tokensSold(), 0);
        assertEq(out, 970 * USDC - KrakTax.taxOf(970 * USDC), "gets the net back minus 3% sell tax");
    }

    function test_buySlippageReverts() public {
        (uint256 previewOut,,) = curve.quoteBuy(100 * USDC);
        usdc.mint(alice, 100 * USDC);
        vm.startPrank(alice);
        usdc.approve(address(curve), 100 * USDC);
        vm.expectRevert(abi.encodeWithSelector(KrakCurve.Slippage.selector, previewOut, previewOut + 1));
        curve.buy(100 * USDC, previewOut + 1);
        vm.stopPrank();
    }

    function test_sellSlippageReverts() public {
        uint256 bought = _buy(curve, alice, 100 * USDC);
        (uint256 previewOut,) = curve.quoteSell(bought);
        vm.startPrank(alice);
        token.approve(address(curve), bought);
        vm.expectRevert(abi.encodeWithSelector(KrakCurve.Slippage.selector, previewOut, previewOut + 1));
        curve.sell(bought, previewOut + 1);
        vm.stopPrank();
    }

    function test_belowMinTradeReverts() public {
        usdc.mint(alice, MIN_TRADE - 1);
        vm.startPrank(alice);
        usdc.approve(address(curve), MIN_TRADE - 1);
        vm.expectRevert(abi.encodeWithSelector(KrakCurve.BelowMinTrade.selector, MIN_TRADE - 1, MIN_TRADE));
        curve.buy(MIN_TRADE - 1, 0);
        vm.stopPrank();
    }

    function test_buyForSendsTokensToRecipient() public {
        usdc.mint(alice, 10 * USDC);
        vm.startPrank(alice);
        usdc.approve(address(curve), 10 * USDC);
        uint256 out = curve.buyFor(bob, 10 * USDC, 0);
        vm.stopPrank();
        assertEq(token.balanceOf(bob), out);
        assertEq(token.balanceOf(alice), 0);
    }

    function test_graduationFillsExactlyAndMigrates() public {
        uint256 out = _buy(curve, alice, 100_000 * USDC);

        assertEq(out, curve.CURVE_SUPPLY());
        assertTrue(curve.graduated());
        assertTrue(curve.migrated(), "migration ran inside the graduating buy");
        // Only the quote needed to sell out (50,000 net of tax) was pulled; the rest stayed with the buyer.
        uint256 used = 100_000 * USDC - usdc.balanceOf(alice);
        assertEq(used, KrakTax.grossForNet(THRESHOLD));
        // Principal and the utility reserve went to the v4 pool, the 200M tokens too.
        assertEq(curve.principal(), 0);
        assertEq(curve.utilityReserve(), 0);
        assertEq(token.balanceOf(address(curve)), 0);
    }

    function test_tradingStopsAfterGraduation() public {
        _buy(curve, alice, 100_000 * USDC);

        usdc.mint(bob, 10 * USDC);
        vm.startPrank(bob);
        usdc.approve(address(curve), 10 * USDC);
        vm.expectRevert(KrakCurve.CurveGraduated.selector);
        curve.buy(10 * USDC, 0);
        vm.stopPrank();

        vm.startPrank(alice);
        token.approve(address(curve), 1e18);
        vm.expectRevert(KrakCurve.CurveGraduated.selector);
        curve.sell(1e18, 0);
        vm.stopPrank();

        (uint256 o,,) = curve.quoteBuy(10 * USDC);
        assertEq(o, 0);
    }

    function test_creatorClaimsFees() public {
        _buy(curve, alice, 10_000 * USDC);
        uint256 owed = curve.creatorFees();
        assertEq(owed, 150 * USDC);

        vm.prank(alice);
        vm.expectRevert(KrakCurve.OnlyCreator.selector);
        curve.claimCreatorFees();

        vm.prank(creator);
        uint256 got = curve.claimCreatorFees();
        assertEq(got, owed);
        assertEq(usdc.balanceOf(creator), owed);
        assertEq(curve.creatorFees(), 0);
    }

    function test_protocolFeesGoToTreasury() public {
        _buy(curve, alice, 10_000 * USDC);
        vm.prank(bob); // anyone can trigger; money only goes to the treasury
        uint256 got = curve.claimProtocolFees();
        assertEq(got, 100 * USDC);
        assertEq(usdc.balanceOf(treasury), 100 * USDC);
        assertEq(curve.protocolFees(), 0);
    }

    function test_setCreator() public {
        address next = makeAddr("next");
        vm.prank(alice);
        vm.expectRevert(KrakCurve.OnlyCreator.selector);
        curve.setCreator(next);

        vm.prank(creator);
        curve.setCreator(next);
        assertEq(curve.creator(), next);
    }

    function test_devBuyAtLaunch() public {
        (KrakToken t2, KrakCurve c2) = _launch(bob, 500 * USDC);
        assertGt(t2.balanceOf(bob), 0);
        assertEq(c2.creator(), bob);
        assertEq(usdc.balanceOf(address(factory)), 0);
        assertEq(usdc.allowance(address(factory), address(c2)), 0);
    }

    function test_devBuyIsCappedAtFivePercent() public {
        // ~860 USDC buys 50M tokens on the default curve; 1,000 USDC would buy more.
        usdc.mint(bob, 1_000 * USDC);
        vm.startPrank(bob);
        usdc.approve(address(factory), 1_000 * USDC);
        vm.expectPartialRevert(KrakFactory.DevBuyTooLarge.selector);
        factory.launchToken(
            IKrakFactory.LaunchParams({name: "Big", symbol: "BIG", metadataURI: "", initialBuyAmount: 1_000 * USDC})
        );
        vm.stopPrank();

        (KrakToken t2,) = _launch(bob, 850 * USDC);
        assertLe(t2.balanceOf(bob), factory.MAX_DEV_BUY_TOKENS());
        assertGt(t2.balanceOf(bob), 49_000_000e18);
    }

    function test_implementationCannotBeInitialised() public {
        vm.expectRevert();
        curveImpl.initialize(token, alice, usdc, THRESHOLD, MIN_TRADE, tydro, address(migrator));
    }

    function test_curveCannotBeReinitialised() public {
        vm.expectRevert();
        curve.initialize(token, alice, usdc, THRESHOLD, MIN_TRADE, tydro, address(migrator));
    }

    /// @notice Whatever happens right before the sell-out point (a buy that leaves only dust, then a small sell),
    ///         the next big buy always completes the curve instead of reverting.
    function testFuzz_curveCanAlwaysGraduate(uint256 first, uint256 sellPart) public {
        uint256 full = KrakTax.grossForNet(THRESHOLD);
        first = bound(first, full - 3 * USDC, full - 1);
        uint256 bought = _buy(curve, alice, first);
        assertFalse(curve.graduated());

        sellPart = bound(sellPart, 0, bought / 1e6);
        if (sellPart != 0) {
            (uint256 out,) = curve.quoteSell(sellPart);
            if (out != 0) _sell(curve, token, alice, sellPart);
        }

        _buy(curve, bob, 10_000 * USDC);
        assertTrue(curve.graduated());
        assertEq(curve.tokensSold(), curve.CURVE_SUPPLY());
        assertGe(curve.totalAssets(), _senior(curve));
    }

    /// @notice Buying then selling never returns more than was paid (no free money from rounding).
    function testFuzz_roundTripNeverProfits(uint256 first, uint256 amount) public {
        first = bound(first, 0, 40_000 * USDC);
        amount = bound(amount, MIN_TRADE, 9_000 * USDC);
        if (first >= MIN_TRADE) _buy(curve, bob, first);

        uint256 bought = _buy(curve, alice, amount);
        uint256 out = _sell(curve, token, alice, bought);
        assertLe(out, amount);
    }
}
