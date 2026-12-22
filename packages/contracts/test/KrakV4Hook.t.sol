// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {Vm} from "forge-std/Vm.sol";
import {KrakBase} from "./utils/KrakBase.sol";
import {KrakCurve} from "../src/KrakCurve.sol";
import {KrakToken} from "../src/KrakToken.sol";
import {KrakV4Hook} from "../src/KrakV4Hook.sol";
import {KrakTax} from "../src/libraries/KrakTax.sol";

/// @notice The 3/3 tax on the graduated v4 pool, for all four swap shapes, plus claims and access control.
contract KrakV4HookTest is KrakBase {
    KrakToken token;
    KrakCurve curve;

    function setUp() public override {
        super.setUp();
        (token, curve) = _graduate(alice);
        usdc.mint(bob, 1_000_000 * USDC);
    }

    function _booked() internal view returns (uint256) {
        return hook.creatorFees(address(token)) + hook.protocolFees() + hook.stakerReserve();
    }

    function _claimBalance() internal view returns (uint256) {
        return manager.balanceOf(address(hook), Currency.wrap(address(usdc)).toId());
    }

    function test_exactInputBuyPays3PercentOfTheUsdcIn() public {
        (uint256 paid, uint256 got) = _swap(token, bob, true, true, 1_000 * USDC);
        assertEq(paid, 1_000 * USDC);
        assertGt(got, 0);
        assertEq(hook.creatorFees(address(token)), 15 * USDC);
        assertEq(hook.protocolFees(), 10 * USDC);
        assertEq(hook.stakerReserve(), 5 * USDC);
        assertEq(_claimBalance(), 30 * USDC, "tax held as ERC-6909 claims");
    }

    function test_everySwapEmitsSwappedForTheIndexer() public {
        vm.recordLogs();
        (uint256 paid, uint256 got) = _swap(token, bob, true, true, 1_000 * USDC);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(hook) || logs[i].topics[0] != KrakV4Hook.Swapped.selector) continue;
            found = true;
            assertEq(address(uint160(uint256(logs[i].topics[1]))), address(token));
            assertEq(address(uint160(uint256(logs[i].topics[2]))), address(swapRouter));
            (bool isBuy, uint256 quoteAmount, uint256 tokenAmount, uint256 tax) =
                abi.decode(logs[i].data, (bool, uint256, uint256, uint256));
            assertTrue(isBuy);
            assertEq(quoteAmount + tax, paid, "pool side + tax = what the trader paid");
            assertEq(tax, 30 * USDC);
            assertEq(tokenAmount, got);
        }
        assertTrue(found);
    }

    function test_exactOutputBuyPaysTaxOnTop() public {
        (uint256 paid, uint256 got) = _swap(token, bob, true, false, 1_000_000e18);
        assertEq(got, 1_000_000e18);
        uint256 tax = _booked();
        assertEq(tax, KrakTax.taxOnNet(paid - tax), "3% of everything paid");
    }

    function test_exactInputSellTakesTaxFromTheUsdcOut() public {
        uint256 tokensIn = 5_000_000e18;
        vm.prank(alice);
        token.transfer(bob, tokensIn);
        (uint256 paid, uint256 received) = _swap(token, bob, false, true, tokensIn);
        assertEq(paid, tokensIn);
        uint256 tax = _booked();
        assertEq(tax, KrakTax.taxOf(received + tax), "3% of the gross USDC out");
    }

    function test_exactOutputSellDeliversTheNetAmount() public {
        vm.prank(alice);
        token.transfer(bob, 50_000_000e18);
        (, uint256 received) = _swap(token, bob, false, false, 500 * USDC);
        assertEq(received, 500 * USDC);
        assertEq(_booked(), KrakTax.taxOnNet(500 * USDC));
    }

    function test_tokenItselfHasNoTax() public {
        vm.prank(alice);
        token.transfer(bob, 1e18);
        assertEq(token.balanceOf(bob), 1e18);
    }

    function test_hookNeverReceivesTokens() public {
        _swap(token, bob, true, true, 1_000 * USDC);
        vm.prank(alice);
        token.transfer(bob, 1_000_000e18);
        _swap(token, bob, false, true, 1_000_000e18);
        assertEq(token.balanceOf(address(hook)), 0, "no token tax, nothing to dump");
        assertEq(manager.balanceOf(address(hook), Currency.wrap(address(token)).toId()), 0);
    }

    function test_creatorAndProtocolClaim() public {
        _swap(token, bob, true, true, 10_000 * USDC);
        vm.prank(bob);
        vm.expectRevert(KrakV4Hook.OnlyCreator.selector);
        hook.claimCreatorFees(address(token));

        uint256 before = usdc.balanceOf(creator);
        vm.prank(creator);
        assertEq(hook.claimCreatorFees(address(token)), 150 * USDC);
        assertEq(usdc.balanceOf(creator) - before, 150 * USDC);

        vm.prank(bob);
        assertEq(hook.claimProtocolFees(), 100 * USDC);
        assertEq(usdc.balanceOf(treasury) >= 100 * USDC, true);
        assertEq(_claimBalance(), hook.stakerReserve(), "only the staker share is left");
    }

    function test_creatorRoleFollowsTheCurve() public {
        _swap(token, bob, true, true, 1_000 * USDC);
        address next = makeAddr("next");
        vm.prank(creator);
        curve.setCreator(next);
        vm.prank(creator);
        vm.expectRevert(KrakV4Hook.OnlyCreator.selector);
        hook.claimCreatorFees(address(token));
        vm.prank(next);
        assertEq(hook.claimCreatorFees(address(token)), 15 * USDC);
    }

    function test_callbacksAreOnlyForThePoolManager() public {
        PoolKey memory key = migrator.poolKeyFor(address(token));
        IPoolManager.SwapParams memory p = IPoolManager.SwapParams(true, -1, 0);
        vm.expectRevert(KrakV4Hook.NotPoolManager.selector);
        hook.beforeSwap(address(this), key, p, "");
        vm.expectRevert(KrakV4Hook.NotPoolManager.selector);
        hook.unlockCallback(abi.encode(address(this), uint256(1)));
        vm.expectRevert(KrakV4Hook.NotStake.selector);
        hook.payStakerReward(address(this), 1);
    }

    /// @notice Tax Split Exactness on the v4 side: every swap books exactly 3% (rounded up) and the three parts
    ///         always add up to the ERC-6909 claims the hook holds.
    function testFuzz_everySwapShapeBooksExactly(uint256 amount, uint8 shape) public {
        bool buy = shape % 2 == 0;
        bool exactIn = (shape / 2) % 2 == 0;
        if (buy) {
            amount = exactIn ? bound(amount, 10, 20_000 * USDC) : bound(amount, 1e12, 50_000_000e18);
        } else {
            vm.prank(alice);
            token.transfer(bob, 100_000_000e18);
            amount = exactIn ? bound(amount, 1e15, 100_000_000e18) : bound(amount, 10, 5_000 * USDC);
        }
        (uint256 paid, uint256 received) = _swap(token, bob, buy, exactIn, amount);
        uint256 tax = _booked();
        assertEq(_claimBalance(), tax);
        if (buy && exactIn) assertEq(tax, KrakTax.taxOf(paid));
        if (buy && !exactIn) assertEq(tax, KrakTax.taxOnNet(paid - tax));
        if (!buy && exactIn) assertEq(tax, KrakTax.taxOf(received + tax));
        if (!buy && !exactIn) assertEq(tax, KrakTax.taxOnNet(received));
    }
}
