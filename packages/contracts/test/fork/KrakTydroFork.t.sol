// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {ITydroPool} from "../../src/interfaces/ITydroPool.sol";
import {KrakBase} from "../utils/KrakBase.sol";
import {KrakCurve} from "../../src/KrakCurve.sol";
import {KrakToken} from "../../src/KrakToken.sol";

/// @notice Fork test against the REAL native USDC, Tydro pool and Uniswap v4 PoolManager on Ink mainnet
///         (addresses from packages/shared/src/addresses.ts, checked on-chain by `npm run check:ink`).
/// @dev Skipped unless INK_RPC_URL is set:  INK_RPC_URL=https://rpc-gel.inkonchain.com forge test --mc Fork
contract KrakTydroForkTest is KrakBase {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    IERC20 constant REAL_USDC = IERC20(0x2D270e6886d130D724215A266106e6832161EAEd);
    ITydroPool constant TYDRO = ITydroPool(0x2816cf15F6d2A220E789aA011D5EE4eB6c47FEbA);
    IPoolManager constant POOL_MANAGER = IPoolManager(0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32);
    uint256 constant U = 1e6;

    bool forked;
    IERC20 aReal;
    KrakCurve curve;
    KrakToken token;

    function setUp() public override {
        string memory rpc = vm.envOr("INK_RPC_URL", string(""));
        if (bytes(rpc).length == 0) return;
        vm.createSelectFork(rpc);
        forked = true;

        _deployKrak(REAL_USDC, TYDRO, POOL_MANAGER);
        manager = POOL_MANAGER;
        swapRouter = new PoolSwapTest(POOL_MANAGER);
        aReal = IERC20(TYDRO.getReserveAToken(address(REAL_USDC)));
        (token, curve) = _launch(creator, 0);

        // Fund test users from the aToken contract, which holds Tydro's USDC liquidity (fork only).
        vm.startPrank(address(aReal));
        REAL_USDC.transfer(alice, 80_000 * U);
        REAL_USDC.transfer(bob, 5_000 * U);
        vm.stopPrank();
    }

    function _realBuy(address who, uint256 amount) internal returns (uint256 out) {
        vm.startPrank(who);
        REAL_USDC.approve(address(curve), amount);
        out = curve.buy(amount, 0);
        vm.stopPrank();
    }

    function test_fork_realTydroIsWired() public {
        if (!forked) vm.skip(true);
        assertTrue(curve.yieldActive());
        assertEq(address(curve.aToken()), address(aReal));
    }

    function test_fork_buyEarnsYieldAndHolderCanExit() public {
        if (!forked) vm.skip(true);
        uint256 bought = _realBuy(alice, 10_000 * U);
        assertApproxEqAbs(aReal.balanceOf(address(curve)), 9_000 * U, 2, "90% parked in Tydro");
        assertEq(REAL_USDC.balanceOf(address(curve)), 1_000 * U, "10% buffer");

        vm.warp(block.timestamp + 30 days);
        uint256 y = curve.harvestYield();
        emit log_named_uint("30-day yield on 9,000 USDC (micro-USDC)", y);
        assertGt(y, 0, "real Tydro pays interest on USDC");

        vm.startPrank(alice);
        token.approve(address(curve), bought);
        uint256 out = curve.sell(bought, 0);
        vm.stopPrank();
        assertEq(out, 9_700 * U - 291 * U);
        assertEq(curve.principal(), 0);

        vm.prank(creator);
        assertGt(curve.claimCreatorFees(), 150 * U, "1.5% tax plus 20% of the yield");
        curve.claimProtocolFees();
        assertGt(REAL_USDC.balanceOf(treasury), 0);
        assertGe(
            curve.totalAssets(), curve.principal() + curve.creatorFees() + curve.utilityReserve() + curve.protocolFees()
        );
    }

    function test_fork_emergencyExit() public {
        if (!forked) vm.skip(true);
        _realBuy(alice, 10_000 * U);
        vm.prank(admin);
        uint256 got = factory.emergencyExitYield(address(curve));
        assertApproxEqAbs(got, 9_000 * U, 2);
        assertEq(aReal.balanceOf(address(curve)), 0);
        assertFalse(curve.yieldActive());
    }

    /// @notice The whole life cycle on the real Ink contracts: curve -> Tydro -> graduation -> migration into the
    ///         official v4 PoolManager -> taxed swaps -> creator claim -> staking reward.
    function test_fork_graduateMigrateSwapStake() public {
        if (!forked) vm.skip(true);
        _realBuy(alice, 70_000 * U);
        assertTrue(curve.migrated(), "migrated inside the graduating buy");

        PoolKey memory key = migrator.poolKeyFor(address(token));
        uint128 liq = POOL_MANAGER.getLiquidity(key.toId());
        assertGt(liq, 0, "pool has the locked liquidity");

        // Alice stakes half her tokens, Bob buys on the v4 pool: 0.5% of the tax goes to stakers.
        uint256 half = token.balanceOf(alice) / 2;
        vm.startPrank(alice);
        token.approve(address(stake), half);
        stake.stake(address(token), half);
        vm.stopPrank();

        (uint256 paid, uint256 got) = _swap(token, bob, true, true, 1_000 * U);
        assertEq(paid, 1_000 * U);
        assertGt(got, 0);
        assertEq(hook.creatorFees(address(token)), 15 * U, "1.5% of 1,000 USDC");
        assertEq(hook.protocolFees(), 10 * U);
        assertApproxEqAbs(stake.pending(address(token), alice), 5 * U, 1);

        // Bob sells back: tax taken from his USDC output, never in tokens.
        uint256 before = REAL_USDC.balanceOf(bob);
        _swap(token, bob, false, true, got);
        assertGt(REAL_USDC.balanceOf(bob), before);

        vm.prank(creator);
        uint256 c = hook.claimCreatorFees(address(token));
        assertGt(c, 15 * U);
        vm.prank(alice);
        assertGt(stake.claim(address(token)), 5 * U);
        vm.prank(alice);
        stake.unstake(address(token), half);
        assertEq(POOL_MANAGER.getLiquidity(key.toId()), liq, "LP untouched: locked");
    }
}
