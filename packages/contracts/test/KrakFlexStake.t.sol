// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {KrakBase} from "./utils/KrakBase.sol";
import {KrakCurve} from "../src/KrakCurve.sol";
import {KrakToken} from "../src/KrakToken.sol";
import {KrakFlexStake} from "../src/KrakFlexStake.sol";

/// @notice Flexible staking: 0.5% of every v4 swap in USDC, pro rata, unstake any time (SPEC invariant 4).
contract KrakFlexStakeTest is KrakBase {
    KrakToken token;
    KrakCurve curve;
    address carol = makeAddr("carol");

    function setUp() public override {
        super.setUp();
        (token, curve) = _graduate(alice);
        usdc.mint(bob, 1_000_000 * USDC);
        vm.startPrank(alice);
        token.transfer(carol, 100_000_000e18);
        token.approve(address(stake), type(uint256).max);
        vm.stopPrank();
        vm.prank(carol);
        token.approve(address(stake), type(uint256).max);
    }

    function _stake(address who, uint256 amount) internal {
        vm.prank(who);
        stake.stake(address(token), amount);
    }

    function test_cannotStakeBeforeMigration() public {
        (KrakToken t2, KrakCurve c2) = _launch(creator, 0);
        _buy(c2, bob, 100 * USDC);
        vm.startPrank(bob);
        t2.approve(address(stake), 1e18);
        vm.expectRevert(abi.encodeWithSelector(KrakFlexStake.NotMigrated.selector, address(t2)));
        stake.stake(address(t2), 1e18);
        vm.stopPrank();
    }

    function test_rewardsAreSharedProRata() public {
        _stake(alice, 300_000_000e18);
        _stake(carol, 100_000_000e18);
        _swap(token, bob, true, true, 10_000 * USDC); // 0.5% = 50 USDC to stakers

        assertApproxEqAbs(stake.pending(address(token), alice), 37_500_000, 1);
        assertApproxEqAbs(stake.pending(address(token), carol), 12_500_000, 1);

        uint256 before = usdc.balanceOf(alice);
        vm.prank(alice);
        uint256 got = stake.claim(address(token));
        assertApproxEqAbs(got, 37_500_000, 1);
        assertEq(usdc.balanceOf(alice) - before, got);
    }

    function test_unstakeAnyTimeNoPenalty() public {
        uint256 before = token.balanceOf(carol);
        _stake(carol, 100_000_000e18);
        vm.prank(carol);
        stake.unstake(address(token), 100_000_000e18);
        assertEq(token.balanceOf(carol), before, "100% back, same block");
    }

    function test_rewardsKeptAfterUnstake() public {
        _stake(carol, 100_000_000e18);
        _swap(token, bob, true, true, 1_000 * USDC);
        vm.prank(carol);
        stake.unstake(address(token), 100_000_000e18);
        assertApproxEqAbs(stake.pending(address(token), carol), 5 * USDC, 1);
        vm.prank(carol);
        assertApproxEqAbs(stake.claim(address(token)), 5 * USDC, 1);
    }

    function test_rewardsWithNobodyStakedWaitForStakers() public {
        _swap(token, bob, true, true, 1_000 * USDC); // 5 USDC queued
        _stake(carol, 100_000_000e18);
        assertEq(stake.pending(address(token), carol), 0);
        _swap(token, bob, true, true, 1_000 * USDC); // queued 5 + new 5 go to carol
        assertApproxEqAbs(stake.pending(address(token), carol), 10 * USDC, 1);
    }

    /// @notice SPEC invariant 4: unstake never depends on an outside call. Even with the hook completely
    ///         broken, stakers get their tokens back.
    function test_unstakeWorksEvenIfTheHookIsBroken() public {
        _stake(carol, 100_000_000e18);
        _swap(token, bob, true, true, 1_000 * USDC);
        vm.etch(address(hook), hex"fe"); // hook now reverts on every call
        vm.prank(carol);
        stake.unstake(address(token), 100_000_000e18);
        assertEq(token.balanceOf(carol), 100_000_000e18);
    }

    function test_onlyHookNotifies() public {
        vm.expectRevert(KrakFlexStake.NotHook.selector);
        stake.notifyReward(address(token), 1);
    }

    function test_setHookOnlyOnce() public {
        vm.expectRevert(KrakFlexStake.AlreadySet.selector);
        stake.setHook(alice);
    }

    function test_cannotUnstakeMoreThanStaked() public {
        _stake(carol, 10e18);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(KrakFlexStake.InsufficientStake.selector, 10e18, 11e18));
        stake.unstake(address(token), 11e18);
    }

    function testFuzz_claimsNeverExceedWhatWasBooked(uint256 a, uint256 c, uint256 swapIn) public {
        a = bound(a, 1e18, 500_000_000e18);
        c = bound(c, 1, 100_000_000e18);
        swapIn = bound(swapIn, USDC, 100_000 * USDC);
        _stake(alice, a);
        _stake(carol, c);
        _swap(token, bob, true, true, swapIn);
        uint256 booked = hook.stakerReserve();
        vm.prank(alice);
        uint256 x = stake.claim(address(token));
        vm.prank(carol);
        uint256 y = stake.claim(address(token));
        assertLe(x + y, booked);
        assertApproxEqAbs(x + y, booked, 2);
    }
}
