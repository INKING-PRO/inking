// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {Position} from "v4-core/src/libraries/Position.sol";
import {CustomRevert} from "v4-core/src/libraries/CustomRevert.sol";
import {KrakBase} from "./utils/KrakBase.sol";
import {KrakCurve} from "../src/KrakCurve.sol";
import {KrakToken} from "../src/KrakToken.sol";
import {KrakV4Migrator} from "../src/KrakV4Migrator.sol";
import {KrakV4Hook} from "../src/KrakV4Hook.sol";
import {KrakTax} from "../src/libraries/KrakTax.sol";

/// @notice Graduation -> Uniswap v4 migration: pool, price, locked liquidity, fees, and every way it can go wrong.
contract KrakMigrationTest is KrakBase {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    uint256 constant VT = 1_074_000_000e18;
    uint256 constant VQ = 17_125 * USDC;

    function _positionLiquidity(KrakToken token) internal view returns (uint128) {
        PoolKey memory key = migrator.poolKeyFor(address(token));
        bytes32 posId =
            Position.calculatePositionKey(address(migrator), migrator.TICK_LOWER(), migrator.TICK_UPPER(), bytes32(0));
        return manager.getPositionLiquidity(key.toId(), posId);
    }

    function test_graduatingBuyMigratesIntoV4() public {
        (KrakToken token, KrakCurve curve) = _launch(creator, 0);
        _buy(curve, alice, 20_000 * USDC); // some volume first: the utility reserve grows
        uint256 protocolBefore = curve.protocolFees();
        uint256 utilityBefore = curve.utilityReserve();
        _buy(curve, bob, 100_000 * USDC);
        uint256 used = 100_000 * USDC - usdc.balanceOf(bob);
        uint256 tax = KrakTax.taxOf(used);
        (, uint256 taxProtocol, uint256 taxUtility) = KrakTax.split(tax);

        assertTrue(curve.migrated());
        PoolKey memory key = migrator.poolKeyFor(address(token));
        assertEq(address(key.hooks), address(hook));
        assertEq(key.fee, 0);
        // 2% of the 50,000 raised = 1,000 USDC migration fee to the protocol, on top of the buy's 1% tax.
        assertEq(curve.protocolFees() - protocolBefore, taxProtocol + 1_000 * USDC);
        // The pool got the other 98% plus the whole utility reserve (LP boost); dust went to the treasury.
        uint256 toPool = 49_000 * USDC + utilityBefore + taxUtility;
        assertApproxEqAbs(usdc.balanceOf(address(manager)), toPool, 100);
        assertEq(usdc.balanceOf(address(manager)) + usdc.balanceOf(treasury), toPool);
        // All 200M migration tokens are in the pool (a few wei of rounding go to the burn address).
        assertApproxEqAbs(token.balanceOf(address(manager)), curve.MIGRATION_SUPPLY(), 1e12);
        assertEq(token.balanceOf(address(migrator)), 0);
        assertEq(usdc.balanceOf(address(migrator)), 0);
        assertGt(_positionLiquidity(token), 0);
        // Creator and protocol fees stay in the curve, fully covered.
        assertGe(curve.totalAssets(), curve.creatorFees() + curve.protocolFees());
    }

    function test_poolOpensAtTheCurvesLastPricePlusBoost() public {
        (KrakToken token, KrakCurve curve) = _graduate(alice);
        PoolKey memory key = migrator.poolKeyFor(address(token));
        (uint160 sqrtP,,,) = manager.getSlot0(key.toId());
        bool quoteIs0 = Currency.unwrap(key.currency0) == address(usdc);

        // Curve's last price in quote units per 1e18 tokens.
        uint256 curvePrice = (VQ + THRESHOLD) * 1e18 / (VT - curve.CURVE_SUPPLY());
        // Pool price from sqrtPriceX96 (raw currency1 per currency0), converted to quote per 1e18 tokens.
        uint256 p192 = uint256(sqrtP) * uint256(sqrtP);
        uint256 poolPrice = quoteIs0 ? (uint256(1e18) << 192) / p192 : (p192 * 1e18) >> 192;
        // The pool opens at quote/tokens handed over: 98% of the raise + utility boost, over 200M tokens.
        assertApproxEqRel(poolPrice, curvePrice, 0.03e18, "within the 2% fee and the LP boost");
    }

    function test_liquidityIsLockedForever() public {
        (KrakToken token,) = _graduate(alice);
        uint128 l = _positionLiquidity(token);
        assertGt(l, 0);
        // The migrator exposes no way to touch the position; even a direct unlockCallback is refused.
        bytes memory data = abi.encode(migrator.poolKeyFor(address(token)), uint128(1));
        vm.expectRevert(KrakV4Migrator.NotPoolManager.selector);
        migrator.unlockCallback(data);
        // Trading does not change the locked position.
        _swap(token, alice, false, true, 1_000_000e18);
        assertEq(_positionLiquidity(token), l);
    }

    function test_migrateIsOneShotAndOnlyAfterGraduation() public {
        (, KrakCurve curve) = _launch(creator, 0);
        vm.expectRevert(KrakCurve.NotGraduated.selector);
        curve.migrate();
        vm.expectRevert(KrakCurve.OnlySelf.selector);
        curve.migrateFromBuy();
        _buy(curve, alice, 100_000 * USDC);
        vm.expectRevert(KrakCurve.AlreadyMigrated.selector);
        curve.migrate();
    }

    function test_onlyTheTokensCurveCanMigrate() public {
        (KrakToken token,) = _launch(creator, 0);
        vm.expectRevert(KrakV4Migrator.NotYourCurve.selector);
        migrator.migrate(IERC20(address(token)), 1, 1);
    }

    function test_nobodyElseCanOpenAPoolWithTheHook() public {
        (KrakToken token,) = _launch(creator, 0);
        PoolKey memory key = migrator.poolKeyFor(address(token));
        vm.expectRevert(); // wrapped NotMigrator from the hook
        manager.initialize(key, 2 ** 96);

        vm.expectRevert(KrakV4Hook.NotMigrator.selector);
        hook.registerPool(key, address(token), address(0));
    }

    function test_migrationRetriesWhenTydroIsIlliquid() public {
        (KrakToken token, KrakCurve curve) = _launch(creator, 0);
        _buy(curve, alice, 40_000 * USDC);
        tydro.simulateBorrow(address(usdc), tydro.availableLiquidity(address(usdc)), address(0xB0B));

        _buy(curve, bob, 100_000 * USDC); // graduates, migration cannot pull from Tydro yet
        assertTrue(curve.graduated());
        assertFalse(curve.migrated(), "buy succeeded, migration postponed");

        vm.startPrank(address(0xB0B));
        usdc.approve(address(tydro), type(uint256).max);
        tydro.simulateRepay(address(usdc), tydro.lentOut(address(usdc)));
        vm.stopPrank();
        curve.migrate(); // anyone can finish it
        assertTrue(curve.migrated());
        assertGt(_positionLiquidity(token), 0);
    }

    function test_gasOfGraduatingBuyAndV4Swap() public {
        (KrakToken token, KrakCurve curve) = _launch(creator, 0);
        _buy(curve, alice, 30_000 * USDC);
        usdc.mint(bob, 100_000 * USDC);
        vm.startPrank(bob);
        usdc.approve(address(curve), 100_000 * USDC);
        uint256 g = gasleft();
        curve.buy(100_000 * USDC, 0);
        g -= gasleft();
        vm.stopPrank();
        emit log_named_uint("graduating buy incl. Tydro exit + v4 migration (gas)", g);
        assertTrue(curve.migrated());
        assertLt(g, 3_000_000);

        usdc.mint(bob, 1_000 * USDC);
        g = gasleft();
        _swap(token, bob, true, true, 1_000 * USDC);
        g -= gasleft();
        emit log_named_uint("v4 buy with 3/3 hook tax, via test router (gas)", g);
    }

    function test_feesStayClaimableAfterMigration() public {
        (, KrakCurve curve) = _graduate(alice);
        uint256 c = curve.creatorFees();
        uint256 p = curve.protocolFees();
        vm.prank(creator);
        assertEq(curve.claimCreatorFees(), c);
        assertEq(curve.claimProtocolFees(), p);
        assertEq(usdc.balanceOf(treasury), p);
    }
}
