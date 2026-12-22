// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockUSDe, MockUSDT0} from "../src/mocks/MockUSDe.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";
import {MockTydroPool, MockAToken} from "../src/mocks/MockTydroPool.sol";

/// @notice Checks that the Tydro mock behaves like an Aave v3 pool closely enough to test KrakINK against:
///         deposits come back, interest is shared pro rata, and the risk knobs (crunch, pause, cap) bite.
contract MockTydroPoolTest is Test {
    MockTydroPool pool;
    MockUSDe usde;
    MockAToken aUsde;

    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address borrower = makeAddr("borrower");

    function setUp() public {
        pool = new MockTydroPool();
        usde = new MockUSDe();
        aUsde = MockAToken(pool.listReserve(address(usde), 18));
    }

    function _supply(address who, uint256 amount) internal {
        usde.mint(who, amount);
        vm.startPrank(who);
        usde.approve(address(pool), amount);
        pool.supply(address(usde), amount, who, 0);
        vm.stopPrank();
    }

    function _accrue(uint256 amount) internal {
        usde.mint(address(this), amount);
        usde.approve(address(pool), amount);
        pool.accrueYield(address(usde), amount);
    }

    function test_supplyThenWithdrawAll() public {
        _supply(alice, 1_000e18);
        assertEq(aUsde.balanceOf(alice), 1_000e18);

        vm.prank(alice);
        uint256 got = pool.withdraw(address(usde), type(uint256).max, alice);

        assertEq(got, 1_000e18);
        assertEq(usde.balanceOf(alice), 1_000e18);
        assertEq(aUsde.scaledBalanceOf(alice), 0);
    }

    function test_yieldIsSharedProRata() public {
        _supply(alice, 300e18);
        _supply(bob, 100e18);
        _accrue(40e18); // 10% on 400

        assertApproxEqAbs(aUsde.balanceOf(alice), 330e18, 1);
        assertApproxEqAbs(aUsde.balanceOf(bob), 110e18, 1);
        // The pool never owes more than it holds.
        assertGe(usde.balanceOf(address(pool)), aUsde.totalSupply());
    }

    function test_partialWithdrawAfterYield() public {
        _supply(alice, 100e18);
        _accrue(5e18);

        vm.prank(alice);
        pool.withdraw(address(usde), 50e18, alice);

        assertEq(usde.balanceOf(alice), 50e18);
        assertApproxEqAbs(aUsde.balanceOf(alice), 55e18, 1);
    }

    function test_liquidityCrunchBlocksWithdraw() public {
        _supply(alice, 100e18);
        pool.simulateBorrow(address(usde), 95e18, borrower);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MockTydroPool.InsufficientLiquidity.selector, 5e18, 10e18));
        pool.withdraw(address(usde), 10e18, alice);

        // Small withdrawals that fit the remaining liquidity still work.
        vm.prank(alice);
        pool.withdraw(address(usde), 5e18, alice);

        // After repayment the rest can leave.
        vm.startPrank(borrower);
        usde.approve(address(pool), 95e18);
        pool.simulateRepay(address(usde), 95e18);
        vm.stopPrank();
        vm.prank(alice);
        pool.withdraw(address(usde), type(uint256).max, alice);
        assertEq(usde.balanceOf(alice), 100e18);
    }

    function test_pausedReserveBlocksSupplyAndWithdraw() public {
        _supply(alice, 10e18);
        pool.setReservePaused(address(usde), true);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MockTydroPool.ReservePaused.selector, address(usde)));
        pool.withdraw(address(usde), 1e18, alice);

        usde.mint(bob, 1e18);
        vm.startPrank(bob);
        usde.approve(address(pool), 1e18);
        vm.expectRevert(abi.encodeWithSelector(MockTydroPool.ReservePaused.selector, address(usde)));
        pool.supply(address(usde), 1e18, bob, 0);
        vm.stopPrank();
    }

    function test_supplyCap() public {
        pool.setSupplyCap(address(usde), 100e18);
        _supply(alice, 100e18);

        usde.mint(bob, 1);
        vm.startPrank(bob);
        usde.approve(address(pool), 1);
        vm.expectRevert(abi.encodeWithSelector(MockTydroPool.SupplyCapExceeded.selector, 100e18, 100e18 + 1));
        pool.supply(address(usde), 1, bob, 0);
        vm.stopPrank();
    }

    function test_unlistedAssetReverts() public {
        MockERC20 other = new MockERC20("Other", "OTH", 18);
        assertEq(pool.getReserveAToken(address(other)), address(0));
        assertEq(pool.getReserveAToken(address(usde)), address(aUsde));
        vm.expectRevert(abi.encodeWithSelector(MockTydroPool.ReserveNotListed.selector, address(other)));
        pool.supply(address(other), 1, address(this), 0);
    }

    function test_adminKnobsAreAdminOnly() public {
        vm.startPrank(alice);
        vm.expectRevert(MockTydroPool.OnlyAdmin.selector);
        pool.setReservePaused(address(usde), true);
        vm.expectRevert(MockTydroPool.OnlyAdmin.selector);
        pool.simulateBorrow(address(usde), 1, alice);
        vm.stopPrank();
    }

    function test_aTokenOnlyPoolCanMint() public {
        vm.expectRevert(MockAToken.OnlyPool.selector);
        aUsde.mint(alice, 1e18);
    }

    function test_sixDecimalAsset() public {
        MockUSDT0 usdt0 = new MockUSDT0();
        MockAToken aUsdt0 = MockAToken(pool.listReserve(address(usdt0), 6));
        usdt0.mint(alice, 250e6);
        vm.startPrank(alice);
        usdt0.approve(address(pool), 250e6);
        pool.supply(address(usdt0), 250e6, alice, 0);
        vm.stopPrank();
        assertEq(aUsdt0.balanceOf(alice), 250e6);
        assertEq(aUsdt0.decimals(), 6);
    }

    /// @notice Whatever is supplied and accrued, a full withdrawal returns at least the principal
    ///         (minus at most 1 wei of rounding) and the pool stays solvent.
    function testFuzz_roundTripKeepsPrincipalAndSolvency(uint256 a, uint256 b, uint256 y) public {
        a = bound(a, 1, 1e30);
        b = bound(b, 1, 1e30);
        y = bound(y, 0, 1e29);
        _supply(alice, a);
        _supply(bob, b);
        if (y > 0) _accrue(y);
        assertGe(usde.balanceOf(address(pool)), aUsde.totalSupply());

        vm.prank(alice);
        uint256 got = pool.withdraw(address(usde), type(uint256).max, alice);
        assertGe(got + 1, a);
        assertGe(usde.balanceOf(address(pool)), aUsde.totalSupply());

        vm.prank(bob);
        got = pool.withdraw(address(usde), type(uint256).max, bob);
        assertGe(got + 1, b);
        assertEq(aUsde.scaledTotalSupply(), 0);
    }
}
