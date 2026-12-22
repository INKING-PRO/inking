// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {KrakBase} from "./utils/KrakBase.sol";
import {IKrakFactory} from "../src/interfaces/IKrakFactory.sol";
import {ITydroPool} from "../src/interfaces/ITydroPool.sol";
import {KrakFactory} from "../src/KrakFactory.sol";
import {KrakCurve} from "../src/KrakCurve.sol";
import {KrakToken} from "../src/KrakToken.sol";

/// @notice Launch flow, input checks and the owner's (limited) powers.
contract KrakFactoryTest is KrakBase {
    function _params(string memory name, string memory symbol, string memory uri)
        internal
        pure
        returns (IKrakFactory.LaunchParams memory)
    {
        return IKrakFactory.LaunchParams({name: name, symbol: symbol, metadataURI: uri, initialBuyAmount: 0});
    }

    function test_launchRegistersAndEmits() public {
        vm.expectEmit(false, false, true, false, address(factory));
        emit IKrakFactory.TokenLaunched(address(0), address(0), creator, "", "", "", 0, 0);
        (KrakToken token, KrakCurve curve) = _launch(creator, 0);

        assertEq(factory.curveOf(address(token)), address(curve));
        assertTrue(factory.isCurve(address(curve)));
        assertEq(factory.launchCount(), 1);
        assertEq(token.name(), "Test Launch");
        assertEq(token.symbol(), "TEST");
    }

    function test_launchTradableInTheSameBlock() public {
        (KrakToken token, KrakCurve curve) = _launch(creator, 0);
        uint256 out = _buy(curve, alice, 10 * USDC);
        assertEq(token.balanceOf(alice), out);
    }

    function test_launchInputChecks() public {
        vm.startPrank(creator);
        vm.expectRevert(KrakFactory.BadName.selector);
        factory.launchToken(_params("", "T", ""));
        vm.expectRevert(KrakFactory.BadName.selector);
        factory.launchToken(_params("123456789012345678901234567890123", "T", ""));
        vm.expectRevert(KrakFactory.BadSymbol.selector);
        factory.launchToken(_params("Name", "", ""));
        vm.expectRevert(KrakFactory.BadSymbol.selector);
        factory.launchToken(_params("Name", "1234567890123", ""));
        vm.expectRevert(KrakFactory.BadURI.selector);
        factory.launchToken(_params("Name", "T", string(new bytes(513))));
        vm.stopPrank();
    }

    function test_launchFeeGoesToTreasury() public {
        vm.prank(admin);
        factory.setLaunchFee(2 * USDC);

        usdc.mint(creator, 2 * USDC);
        vm.startPrank(creator);
        usdc.approve(address(factory), 2 * USDC);
        factory.launchToken(_params("Paid", "PAID", ""));
        vm.stopPrank();
        assertEq(usdc.balanceOf(treasury), 2 * USDC);
    }

    function test_settersAreOwnerOnly() public {
        vm.startPrank(alice);
        bytes memory err = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice);
        vm.expectRevert(err);
        factory.setTreasury(alice);
        vm.expectRevert(err);
        factory.setTydroPool(ITydroPool(address(0)));
        vm.expectRevert(err);
        factory.setGraduationThreshold(60_000 * USDC);
        vm.expectRevert(err);
        factory.setMinTrade(2 * USDC);
        vm.expectRevert(err);
        factory.setLaunchFee(1);
        vm.expectRevert(err);
        factory.setYieldPaused(true);
        vm.stopPrank();
    }

    function test_parameterBounds() public {
        vm.startPrank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(KrakFactory.OutOfBounds.selector, 999 * USDC, 1_000 * USDC, 100_000_000 * USDC)
        );
        factory.setGraduationThreshold(999 * USDC);
        vm.expectRevert(abi.encodeWithSelector(KrakFactory.OutOfBounds.selector, 101 * USDC, 0, 100 * USDC));
        factory.setLaunchFee(101 * USDC);
        vm.expectRevert(
            abi.encodeWithSelector(KrakFactory.OutOfBounds.selector, 1_001 * USDC, USDC / 100, 1_000 * USDC)
        );
        factory.setMinTrade(1_001 * USDC);
        vm.expectRevert(KrakFactory.ZeroAddress.selector);
        factory.setTreasury(address(0));
        vm.stopPrank();
    }

    function test_newThresholdOnlyAffectsFutureLaunches() public {
        (, KrakCurve before) = _launch(creator, 0);
        vm.prank(admin);
        factory.setGraduationThreshold(60_000 * USDC);
        (, KrakCurve afterwards) = _launch(creator, 0);
        assertEq(before.graduationThreshold(), THRESHOLD);
        assertEq(afterwards.graduationThreshold(), 60_000 * USDC);
    }

    function test_ownershipIsTwoStep() public {
        vm.prank(admin);
        factory.transferOwnership(alice);
        assertEq(factory.owner(), admin);
        vm.prank(alice);
        factory.acceptOwnership();
        assertEq(factory.owner(), alice);
    }

    function test_constructorRejectsBadInputs() public {
        vm.expectRevert(KrakFactory.ZeroAddress.selector);
        new KrakFactory(
            IERC20(address(usdc)), address(curveImpl), address(0), tydro, THRESHOLD, MIN_TRADE, admin, address(migrator)
        );
        vm.expectRevert(KrakFactory.ZeroAddress.selector);
        new KrakFactory(
            IERC20(address(0)), address(curveImpl), treasury, tydro, THRESHOLD, MIN_TRADE, admin, address(migrator)
        );
        vm.expectRevert(KrakFactory.ZeroAddress.selector);
        new KrakFactory(
            IERC20(address(usdc)), address(curveImpl), treasury, tydro, THRESHOLD, MIN_TRADE, admin, address(0)
        );
    }

    function test_launchGas() public {
        vm.prank(creator);
        uint256 g = gasleft();
        factory.launchToken(_params("Gas", "GAS", "ipfs://x"));
        g -= gasleft();
        emit log_named_uint("launch gas (no dev-buy)", g);
        assertLt(g, 2_000_000);
    }
}
