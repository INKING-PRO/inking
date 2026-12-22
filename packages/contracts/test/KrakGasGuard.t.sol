// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {KrakBase} from "./utils/KrakBase.sol";
import {KrakCurve} from "../src/KrakCurve.sol";
import {KrakToken} from "../src/KrakToken.sol";

/// @notice The curve calls Tydro and the migration inside try/catch. Sending just too little gas must never
///         let a transaction succeed while quietly skipping one of those steps: it reverts instead, so wallets'
///         gas estimates always include them. Each test walks a range of gas limits around the real cost.
contract KrakGasGuardTest is KrakBase {
    /// @dev Calls `data` on `target` as `who` with exactly `gas`; returns whether it succeeded.
    function _callWithGas(address who, address target, bytes memory data, uint256 gas) internal returns (bool ok) {
        vm.prank(who);
        (ok,) = target.call{gas: gas}(data);
    }

    function _gasOf(address who, address target, bytes memory data) internal returns (uint256 used) {
        uint256 snap = vm.snapshotState();
        vm.prank(who);
        uint256 g0 = gasleft();
        (bool ok,) = target.call(data);
        used = g0 - gasleft();
        assertTrue(ok, "reference call must succeed");
        vm.revertToState(snap);
    }

    function test_graduatingBuyNeverSucceedsWithoutMigrating() public {
        (, KrakCurve curve) = _launch(creator, 0);
        uint256 amount = 100_000 * USDC;
        usdc.mint(bob, amount);
        vm.prank(bob);
        usdc.approve(address(curve), amount);
        bytes memory data = abi.encodeCall(curve.buy, (amount, 0));

        uint256 full = _gasOf(bob, address(curve), data);
        uint256 successes;
        uint256 failures;
        for (uint256 g = full / 3; g <= full + full / 10; g += full / 60) {
            uint256 snap = vm.snapshotState();
            if (_callWithGas(bob, address(curve), data, g)) {
                successes++;
                assertTrue(curve.graduated(), "graduated");
                assertTrue(curve.migrated(), "a graduating buy that succeeds has also moved to Uniswap");
            } else {
                failures++;
                assertFalse(curve.graduated(), "a failed buy changes nothing");
            }
            vm.revertToState(snap);
        }
        assertGt(successes, 0, "enough gas works");
        assertGt(failures, 0, "too little gas reverts");
    }

    function test_buyNeverSucceedsWhileSkippingTheTydroDeposit() public {
        (, KrakCurve curve) = _launch(creator, 0);
        uint256 amount = 10_000 * USDC;
        usdc.mint(bob, amount);
        vm.prank(bob);
        usdc.approve(address(curve), amount);
        bytes memory data = abi.encodeCall(curve.buy, (amount, 0));

        uint256 full = _gasOf(bob, address(curve), data);
        uint256 successes;
        for (uint256 g = full / 3; g <= full + full / 10; g += full / 60) {
            uint256 snap = vm.snapshotState();
            if (_callWithGas(bob, address(curve), data, g)) {
                successes++;
                assertGt(aUsdc.balanceOf(address(curve)), 0, "a buy that succeeds has parked the excess in Tydro");
                assertTrue(curve.yieldActive());
            }
            vm.revertToState(snap);
        }
        assertGt(successes, 0);
    }

    function test_sellNeverSucceedsOnAStarvedTydroWithdrawal() public {
        (KrakToken token, KrakCurve curve) = _launch(creator, 0);
        uint256 out = _buy(curve, alice, 20_000 * USDC);
        uint256 parked = aUsdc.balanceOf(address(curve));
        assertGt(parked, 0);
        vm.prank(alice);
        token.approve(address(curve), out);
        // Selling half needs more USDC than the 10% kept ready, so the sell must withdraw from Tydro.
        bytes memory data = abi.encodeCall(curve.sell, (out / 2, 0));

        uint256 full = _gasOf(alice, address(curve), data);
        uint256 successes;
        for (uint256 g = full / 3; g <= full + full / 10; g += full / 60) {
            uint256 snap = vm.snapshotState();
            uint256 before = usdc.balanceOf(alice);
            if (_callWithGas(alice, address(curve), data, g)) {
                successes++;
                assertGt(usdc.balanceOf(alice), before, "seller paid");
                assertLt(aUsdc.balanceOf(address(curve)), parked, "paid from Tydro");
                assertTrue(curve.yieldActive());
            }
            vm.revertToState(snap);
        }
        assertGt(successes, 0);
    }

    function test_realTydroFailureStillLetsTheBuyStand() public {
        // A genuine Tydro problem (paused reserve) is not a gas problem: the graduating buy still succeeds and
        // the move to Uniswap waits for a later migrate(), exactly as before.
        (, KrakCurve curve) = _launch(creator, 0);
        _buy(curve, alice, 20_000 * USDC);
        tydro.setReservePaused(address(usdc), true);
        _buy(curve, bob, 100_000 * USDC);
        assertTrue(curve.graduated());
        assertFalse(curve.migrated());
        tydro.setReservePaused(address(usdc), false);
        curve.migrate();
        assertTrue(curve.migrated());
    }
}
