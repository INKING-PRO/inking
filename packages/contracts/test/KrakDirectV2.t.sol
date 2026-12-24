// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {KrakBase} from "./utils/KrakBase.sol";
import {IKrakFactory} from "../src/interfaces/IKrakFactory.sol";
import {IKrakFlexStake} from "../src/interfaces/IKrakV4Migrator.sol";
import {KrakDirectLauncher} from "../src/KrakDirectLauncher.sol";
import {KrakFlexStake} from "../src/KrakFlexStake.sol";
import {KrakToken} from "../src/KrakToken.sol";
import {KrakV4Hook} from "../src/KrakV4Hook.sol";

/// @notice A second Direct stack (launcher + hook + staking) deployed beside the first one, on the same factory, as
///         on Ink mainnet on 2026-12-24 (script/DeployDirectV2.s.sol). Coins of each stack trade, pay and stake only
///         through their own hook and staking contract; both hooks pay INKING's share to the one factory treasury;
///         crowned Curve coins keep going to the first hook.
contract KrakDirectV2Test is KrakBase {
    using PoolIdLibrary for PoolKey;

    KrakFlexStake stake2;
    KrakDirectLauncher direct2;
    KrakV4Hook hook2;

    function setUp() public override {
        super.setUp();
        stake2 = new KrakFlexStake(factory);
        direct2 = new KrakDirectLauncher(manager, IERC20(address(usdc)), factory);
        address hookAddr =
            address(uint160(uint256(keccak256("krakink.hook.v2"))) & ~uint160(Hooks.ALL_HOOK_MASK) | HOOK_FLAGS);
        // No migrator: only the new launcher can create pools with this hook.
        deployCodeTo(
            "KrakV4Hook.sol:KrakV4Hook",
            abi.encode(
                manager,
                IERC20(address(usdc)),
                IKrakFlexStake(address(stake2)),
                address(0),
                IKrakFactory(address(factory)),
                address(direct2)
            ),
            hookAddr
        );
        hook2 = KrakV4Hook(hookAddr);
        stake2.setHook(hookAddr);
        direct2.initialize(hook2);
    }

    function _launchOn(KrakDirectLauncher launcher, uint8 tier) internal returns (KrakToken) {
        vm.prank(creator);
        (address t,) = launcher.launchDirect(
            IKrakFactory.LaunchParams({name: "Two", symbol: "TWO", metadataURI: "", initialBuyAmount: 0}), tier
        );
        return KrakToken(t);
    }

    /// @dev Exact-in swap on `key`. buy = USDC -> token.
    function _swapOn(PoolKey memory key, KrakToken token, address who, bool buy, uint256 amount)
        internal
        returns (uint256 received)
    {
        bool quoteIs0 = Currency.unwrap(key.currency0) == address(usdc);
        bool zeroForOne = buy == quoteIs0;
        vm.startPrank(who);
        usdc.approve(address(swapRouter), type(uint256).max);
        token.approve(address(swapRouter), type(uint256).max);
        BalanceDelta d = swapRouter.swap(
            key,
            IPoolManager.SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -int256(amount),
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );
        vm.stopPrank();
        received = uint256(uint128(zeroForOne ? d.amount1() : d.amount0()));
    }

    function test_eachStackKeepsItsOwnCoinsFeesAndStakes() public {
        KrakToken one = _launchOn(direct, 1);
        KrakToken two = _launchOn(direct2, 1);
        assertEq(address(direct2.hook()), address(hook2));
        assertEq(PoolId.unwrap(hook.poolOf(address(two))), bytes32(0), "the first hook does not know v2 coins");
        assertEq(PoolId.unwrap(hook2.poolOf(address(one))), bytes32(0), "the v2 hook does not know v1 coins");

        usdc.mint(alice, 2_000 * USDC);
        uint256 gotOne = _swapOn(direct.poolKeyFor(address(one)), one, alice, true, 1_000 * USDC);
        uint256 gotTwo = _swapOn(direct2.poolKeyFor(address(two)), two, alice, true, 1_000 * USDC);
        assertGt(gotOne, 0);
        assertGt(gotTwo, 0);
        // 3% of 1,000 USDC in each hook: 15 / 10 / 5.
        assertEq(hook.creatorFees(address(one)), 15 * USDC);
        assertEq(hook2.creatorFees(address(two)), 15 * USDC);
        assertEq(hook.protocolFees(), 10 * USDC);
        assertEq(hook2.protocolFees(), 10 * USDC);
        assertEq(hook2.stakerReserve(), 5 * USDC);

        // Staking: a v2 coin stakes only in the v2 contract.
        vm.startPrank(alice);
        two.approve(address(stake), gotTwo);
        vm.expectRevert(abi.encodeWithSelector(KrakFlexStake.NotMigrated.selector, address(two)));
        stake.stake(address(two), gotTwo);
        two.approve(address(stake2), gotTwo);
        stake2.stake(address(two), gotTwo);
        vm.stopPrank();
        usdc.mint(bob, 1_000 * USDC);
        _swapOn(direct2.poolKeyFor(address(two)), two, bob, true, 1_000 * USDC);
        // Bob's 5 USDC plus the 5 that waited from alice's own buy.
        assertApproxEqAbs(stake2.pending(address(two), alice), 10 * USDC, 1);
        vm.prank(alice);
        assertApproxEqAbs(stake2.claim(address(two)), 10 * USDC, 1);

        // Creator: each hook pays its own coin's creator.
        vm.startPrank(creator);
        assertEq(hook2.claimCreatorFees(address(two)), 30 * USDC);
        vm.expectRevert(KrakV4Hook.NotRegistered.selector);
        hook2.claimCreatorFees(address(one));
        assertEq(hook.claimCreatorFees(address(one)), 15 * USDC);
        vm.stopPrank();

        // INKING: both hooks pay the one factory treasury, whoever triggers it.
        vm.prank(bob);
        hook.claimProtocolFees();
        vm.prank(bob);
        hook2.claimProtocolFees();
        assertEq(usdc.balanceOf(treasury), 10 * USDC + 20 * USDC);
        vm.prank(admin);
        factory.setTreasury(bob);
        usdc.mint(alice, 100 * USDC);
        _swapOn(direct2.poolKeyFor(address(two)), two, alice, true, 100 * USDC);
        hook2.claimProtocolFees();
        assertEq(usdc.balanceOf(bob) >= 1 * USDC, true, "a new treasury applies to the v2 hook too");
    }

    function test_crownedCurveCoinsStayOnTheFirstHook() public {
        (KrakToken token,) = _graduate(alice);
        assertTrue(PoolId.unwrap(hook.poolOf(address(token))) != bytes32(0), "crowned into the first hook");
        assertEq(PoolId.unwrap(hook2.poolOf(address(token))), bytes32(0));
    }

    function test_onlyTheNewLauncherRegistersInTheNewHook() public {
        KrakToken one = _launchOn(direct, 1);
        PoolKey memory key = direct2.poolKeyFor(address(one));
        vm.prank(address(direct));
        vm.expectRevert(KrakV4Hook.NotMigrator.selector);
        hook2.registerPool(key, address(one), address(direct));
        vm.prank(address(migrator));
        vm.expectRevert(KrakV4Hook.NotMigrator.selector);
        hook2.registerPool(key, address(one), address(migrator));
    }

    function test_newLauncherOpensAtThreeFiveTen() public {
        assertEq(direct2.startMarketCap(0), 3_000 * USDC);
        assertEq(direct2.startMarketCap(1), 5_000 * USDC);
        assertEq(direct2.startMarketCap(2), 10_000 * USDC);
        assertEq(direct2.launchCount(), 0);
        _launchOn(direct2, 0);
        assertEq(direct2.launchCount(), 1);
    }
}
