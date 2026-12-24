// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolManager} from "v4-core/src/PoolManager.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {KrakBase} from "./utils/KrakBase.sol";
import {MockUSDC} from "../src/mocks/MockUSDC.sol";
import {MockAToken} from "../src/mocks/MockTydroPool.sol";
import {ITydroPool} from "../src/interfaces/ITydroPool.sol";
import {IKrakFactory} from "../src/interfaces/IKrakFactory.sol";
import {KrakDirectLauncher} from "../src/KrakDirectLauncher.sol";
import {KrakFactory} from "../src/KrakFactory.sol";
import {KrakFlexStake} from "../src/KrakFlexStake.sol";
import {KrakToken} from "../src/KrakToken.sol";
import {KrakV4Hook} from "../src/KrakV4Hook.sol";

/// @notice Direct launches (straight into a locked Uniswap v4 pool), run twice: once with USDC at a high address
///         (the coin is currency0) and once at a low address (the coin is currency1), so both price layouts are
///         covered.
abstract contract KrakDirectTestBase is KrakBase {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    uint256 constant SUPPLY = 1_000_000_000e18;

    function _usdcAt() internal pure virtual returns (address);

    function setUp() public override {
        address a = _usdcAt();
        deployCodeTo("MockUSDC.sol:MockUSDC", a);
        usdc = MockUSDC(a);
        tydro = _newTydro();
        aUsdc = MockAToken(tydro.getReserveAToken(address(usdc)));
        manager = new PoolManager(address(this));
        _deployKrak(IERC20(address(usdc)), ITydroPool(address(tydro)), manager);
        swapRouter = new PoolSwapTest(manager);
    }

    function _direct(address who, uint8 tier, uint256 firstBuy) internal returns (KrakToken token) {
        if (firstBuy != 0) {
            usdc.mint(who, firstBuy);
            vm.prank(who);
            usdc.approve(address(direct), firstBuy);
        }
        vm.prank(who);
        (address t,) = direct.launchDirect(
            IKrakFactory.LaunchParams({
                name: "Direct Coin", symbol: "DRCT", metadataURI: "", initialBuyAmount: firstBuy
            }),
            tier
        );
        token = KrakToken(t);
    }

    /// @dev Market cap of the whole supply at the pool's current price, in quote units.
    function _mcap(KrakToken token) internal view returns (uint256) {
        PoolKey memory key = direct.poolKeyFor(address(token));
        (uint160 sqrtP,,,) = manager.getSlot0(key.toId());
        uint256 p192 = uint256(sqrtP) * uint256(sqrtP);
        bool tokenIs0 = Currency.unwrap(key.currency0) == address(token);
        // Raw price = currency1 per currency0 = p192 / 2^192.
        return tokenIs0 ? (p192 >> 96) * SUPPLY >> 96 : (SUPPLY << 96) / (p192 >> 96);
    }

    function test_tiersAreThreeFiveAndTenThousand() public view {
        assertEq(direct.startMarketCap(0), 3_000 * USDC);
        assertEq(direct.startMarketCap(1), 5_000 * USDC);
        assertEq(direct.startMarketCap(2), 10_000 * USDC);
    }

    function test_opensAtEachTierWithTheWholeSupplyLocked() public {
        for (uint8 tier; tier < 3; ++tier) {
            KrakToken token = _direct(creator, tier, 0);
            uint256 want = direct.startMarketCap(tier);
            assertApproxEqRel(_mcap(token), want, 0.021e18, "start market cap within one tick spacing of the tier");
            assertApproxEqAbs(token.balanceOf(address(manager)), SUPPLY, 1e12, "whole supply in the pool");
            assertEq(token.balanceOf(address(direct)), 0, "launcher keeps nothing");
            assertEq(direct.creatorOf(address(token)), creator);
            assertTrue(direct.isDirect(address(token)));
            assertEq(
                PoolId.unwrap(hook.poolOf(address(token))), PoolId.unwrap(direct.poolKeyFor(address(token)).toId())
            );
        }
        assertEq(direct.launchCount(), 3);
    }

    function test_buyAndSellPayTheSameThreePercent() public {
        KrakToken token = _direct(creator, 1, 0);
        uint256 before = _mcap(token);
        usdc.mint(alice, 1_000 * USDC);
        (uint256 paid, uint256 got) = _swap(token, alice, true, true, 1_000 * USDC);
        assertEq(paid, 1_000 * USDC);
        assertGt(got, 0);
        assertGt(_mcap(token), before, "a buy moves the price up");
        // 1.5% to the creator, 1.0% protocol, 0.5% stakers: 15 / 10 / 5 USDC.
        assertEq(hook.creatorFees(address(token)), 15 * USDC);
        assertEq(hook.protocolFees(), 10 * USDC);
        assertEq(hook.stakerReserve(), 5 * USDC);

        (, uint256 back) = _swap(token, alice, false, true, got);
        // Buying then selling everything costs the 3% fee twice and nothing else: 0.97 x 0.97 = 94.09%.
        assertApproxEqRel(back, 940.9e6, 0.0005e18, "a round trip pays the fee twice, nothing more");
    }

    function test_creatorFirstBuyIsInTheLaunchAndCapped() public {
        // 200 USDC at the 5,000 default buys about 3.7% of the supply, under the 5% cap.
        KrakToken token = _direct(creator, 1, 200 * USDC);
        uint256 bought = token.balanceOf(creator);
        assertGt(bought, 0);
        assertLe(bought, direct.MAX_DEV_BUY_TOKENS());
        assertEq(usdc.balanceOf(address(direct)), 0, "nothing left behind");
        assertEq(hook.creatorFees(address(token)), 3e6, "the first buy pays the 3% too");

        // At the lowest tier (3,000) about 163 USDC already reaches 5%: 300 USDC is refused.
        usdc.mint(alice, 300 * USDC);
        vm.startPrank(alice);
        usdc.approve(address(direct), 300 * USDC);
        vm.expectRevert();
        direct.launchDirect(
            IKrakFactory.LaunchParams({name: "Low", symbol: "LOW", metadataURI: "", initialBuyAmount: 300 * USDC}), 0
        );
        vm.stopPrank();

        usdc.mint(bob, 20_000 * USDC);
        vm.startPrank(bob);
        usdc.approve(address(direct), 20_000 * USDC);
        vm.expectRevert();
        direct.launchDirect(
            IKrakFactory.LaunchParams({
                name: "Too Much", symbol: "BIG", metadataURI: "", initialBuyAmount: 20_000 * USDC
            }),
            0
        );
        vm.stopPrank();
    }

    function test_stakingOpensRightAway() public {
        KrakToken token = _direct(creator, 1, 0);
        usdc.mint(alice, 2_000 * USDC);
        (, uint256 got) = _swap(token, alice, true, true, 2_000 * USDC);
        vm.startPrank(alice);
        token.approve(address(stake), got);
        stake.stake(address(token), got);
        vm.stopPrank();
        usdc.mint(bob, 1_000 * USDC);
        _swap(token, bob, true, true, 1_000 * USDC);
        // 0.5% of bob's buy (5 USDC) plus the 10 USDC that waited from alice's own buy, when nobody was staked.
        assertApproxEqAbs(stake.pending(address(token), alice), 15 * USDC, 1);
        uint256 b = usdc.balanceOf(alice);
        vm.prank(alice);
        stake.claim(address(token));
        assertApproxEqAbs(usdc.balanceOf(alice) - b, 15 * USDC, 1);
    }

    function test_creatorClaimsAndCanHandOver() public {
        KrakToken token = _direct(creator, 1, 0);
        usdc.mint(alice, 1_000 * USDC);
        _swap(token, alice, true, true, 1_000 * USDC);
        vm.prank(alice);
        vm.expectRevert(KrakV4Hook.OnlyCreator.selector);
        hook.claimCreatorFees(address(token));

        vm.prank(creator);
        direct.setCreator(address(token), bob);
        vm.prank(creator);
        vm.expectRevert(KrakV4Hook.OnlyCreator.selector);
        hook.claimCreatorFees(address(token));
        vm.prank(bob);
        assertEq(hook.claimCreatorFees(address(token)), 15 * USDC);
        assertEq(usdc.balanceOf(bob), 15 * USDC);
    }

    function test_onlyTheTwoRegistrarsCanCreateHookPools() public {
        KrakToken token = _direct(creator, 1, 0);
        PoolKey memory key = direct.poolKeyFor(address(token));
        vm.prank(alice);
        vm.expectRevert(KrakV4Hook.NotMigrator.selector);
        hook.registerPool(key, address(token), alice);
    }

    function test_badInput() public {
        vm.expectRevert(abi.encodeWithSelector(KrakDirectLauncher.BadTier.selector, uint8(3)));
        direct.launchDirect(
            IKrakFactory.LaunchParams({name: "X", symbol: "X", metadataURI: "", initialBuyAmount: 0}), 3
        );
        vm.expectRevert(KrakFactory.BadName.selector);
        direct.launchDirect(IKrakFactory.LaunchParams({name: "", symbol: "X", metadataURI: "", initialBuyAmount: 0}), 1);
        vm.expectRevert(KrakDirectLauncher.NotDeployer.selector);
        vm.prank(alice);
        direct.initialize(hook);
    }

    function testFuzz_roundTripNeverProfitsAndBooksAdd(uint8 tier, uint256 amount) public {
        tier = uint8(bound(tier, 0, 2));
        amount = bound(amount, 1 * USDC, 200_000 * USDC);
        KrakToken token = _direct(creator, tier, 0);
        usdc.mint(alice, amount);
        (uint256 paid, uint256 got) = _swap(token, alice, true, true, amount);
        (, uint256 back) = _swap(token, alice, false, true, got);
        assertLt(back, paid, "never a profit");
        // Every unit of tax booked is backed by the hook's claims in the PoolManager.
        uint256 claims = manager.balanceOf(address(hook), Currency.wrap(address(usdc)).toId());
        assertEq(claims, hook.creatorFees(address(token)) + hook.protocolFees() + hook.stakerReserve());
    }
}

/// @dev USDC at a high address: every coin sorts below it and is currency0.
contract KrakDirectToken0Test is KrakDirectTestBase {
    function _usdcAt() internal pure override returns (address) {
        return address(0xFFFfFFfFfFFffFFfFFFffffFfFfFffFFfFFFFF00);
    }
}

/// @dev USDC at a low address: every coin sorts above it and is currency1.
contract KrakDirectToken1Test is KrakDirectTestBase {
    function _usdcAt() internal pure override returns (address) {
        return address(0x0000000000000000000000000000000000001000);
    }
}
