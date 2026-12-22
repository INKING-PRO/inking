// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {KrakBase} from "../utils/KrakBase.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MockUSDC} from "../../src/mocks/MockUSDC.sol";
import {MockTydroPool, MockAToken} from "../../src/mocks/MockTydroPool.sol";
import {ITydroPool} from "../../src/interfaces/ITydroPool.sol";
import {IKrakFactory} from "../../src/interfaces/IKrakFactory.sol";
import {KrakFactory} from "../../src/KrakFactory.sol";
import {KrakCurve} from "../../src/KrakCurve.sol";
import {KrakToken} from "../../src/KrakToken.sol";

/// @notice Random sequences of trades, interest, harvests, claims, Tydro crunches, pauses and an emergency exit
///         against one curve. The handler deploys the Tydro mock, so it also plays Tydro governance.
contract KrakHandler is Test {
    uint256 constant USDC = 1e6;

    MockUSDC public usdc;
    MockTydroPool public tydro;
    KrakFactory public factory;
    KrakCurve public curve;
    KrakToken public token;
    address public creator;
    address public admin;
    address[] public actors;

    // Ghost accounting.
    uint256 public ghostTax; // every tax booked by a trade
    uint256 public ghostYield; // every harvested yield
    uint256 public ghostCreatorPaid;
    uint256 public ghostProtocolPaid;
    uint256 public ghostCalls;
    uint256 public ghostLent; // liquidity currently borrowed out of the Tydro mock

    constructor(MockUSDC usdc_, address creator_, address admin_) {
        usdc = usdc_;
        creator = creator_;
        admin = admin_;
        tydro = new MockTydroPool();
        tydro.listReserve(address(usdc_), 6);
        for (uint256 i; i < 4; ++i) actors.push(makeAddr(string(abi.encodePacked("actor", vm.toString(i)))));
    }

    function bind(KrakFactory factory_, KrakCurve curve_, KrakToken token_) external {
        factory = factory_;
        curve = curve_;
        token = token_;
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function buy(uint256 who, uint256 amount) external {
        ++ghostCalls;
        if (curve.graduated()) return;
        address a = actors[who % actors.length];
        amount = bound(amount, USDC, 8_000 * USDC); // ~13 buys to sell out: most runs trade the whole time
        (, uint256 tax,) = curve.quoteBuy(amount);
        usdc.mint(a, amount);
        vm.startPrank(a);
        usdc.approve(address(curve), amount);
        try curve.buy(amount, 0) {
            ghostTax += tax;
        } catch {}
        vm.stopPrank();
    }

    function sell(uint256 who, uint256 fraction) external {
        ++ghostCalls;
        if (curve.graduated()) return;
        address a = actors[who % actors.length];
        uint256 amount = token.balanceOf(a) * bound(fraction, 1, 100) / 100;
        if (amount == 0) return;
        (, uint256 tax) = curve.quoteSell(amount);
        vm.startPrank(a);
        token.approve(address(curve), amount);
        try curve.sell(amount, 0) {
            ghostTax += tax;
        } catch {}
        vm.stopPrank();
    }

    function accrue(uint256 amount) external {
        ++ghostCalls;
        if (MockAToken(tydro.getReserveAToken(address(usdc))).scaledTotalSupply() == 0) return;
        amount = bound(amount, 1, 500 * USDC);
        usdc.mint(address(this), amount);
        usdc.approve(address(tydro), amount);
        tydro.accrueYield(address(usdc), amount);
    }

    function harvest() external {
        ++ghostCalls;
        ghostYield += curve.harvestYield();
    }

    function claimCreator() external {
        ++ghostCalls;
        vm.prank(creator);
        try curve.claimCreatorFees() returns (uint256 got) {
            ghostCreatorPaid += got;
        } catch {}
    }

    function claimProtocol() external {
        ++ghostCalls;
        try curve.claimProtocolFees() returns (uint256 got) {
            ghostProtocolPaid += got;
        } catch {}
    }

    /// @dev Borrowers take Tydro's liquidity (crunch), or repay all of it.
    function crunch(bool on, uint256 amount) external {
        ++ghostCalls;
        if (!on) return repayAll();
        uint256 avail = tydro.availableLiquidity(address(usdc));
        if (avail == 0) return;
        amount = bound(amount, 1, avail);
        tydro.simulateBorrow(address(usdc), amount, address(this));
        ghostLent += amount;
    }

    function repayAll() public {
        if (ghostLent == 0) return;
        usdc.approve(address(tydro), ghostLent);
        tydro.simulateRepay(address(usdc), ghostLent);
        ghostLent = 0;
    }

    function setPaused(bool paused) public {
        ++ghostCalls;
        tydro.setReservePaused(address(usdc), paused);
    }

    /// @dev Rare on purpose (1 in 20): after an exit the curve never uses Tydro again.
    function emergencyExit(uint256 seed) external {
        ++ghostCalls;
        if (seed % 20 != 0) return;
        vm.prank(admin);
        factory.emergencyExitYield(address(curve));
    }
}

/// @notice SPEC section 9.2 invariants 1 (Tax Split Exactness) and 2 (Principal Solvency), plus the curve's own.
///         Runs on the full stack, so curves that graduate also migrate into the real v4 PoolManager.
contract KrakInvariantTest is KrakBase {
    KrakCurve curve;
    KrakToken token;
    KrakHandler handler;

    function _newTydro() internal override returns (MockTydroPool) {
        handler = new KrakHandler(usdc, creator, admin);
        return handler.tydro();
    }

    function setUp() public override {
        super.setUp();
        (token, curve) = _launch(creator, 0);
        handler.bind(factory, curve, token);
        targetContract(address(handler));
        bytes4[] memory selectors = new bytes4[](9);
        selectors[0] = KrakHandler.buy.selector;
        selectors[1] = KrakHandler.sell.selector;
        selectors[2] = KrakHandler.accrue.selector;
        selectors[3] = KrakHandler.harvest.selector;
        selectors[4] = KrakHandler.claimCreator.selector;
        selectors[5] = KrakHandler.claimProtocol.selector;
        selectors[6] = KrakHandler.crunch.selector;
        selectors[7] = KrakHandler.setPaused.selector;
        selectors[8] = KrakHandler.emergencyExit.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: selectors}));
    }

    function _senior() internal view returns (uint256) {
        return curve.principal() + curve.creatorFees() + curve.utilityReserve();
    }

    /// @notice Invariant 2: traders and the creator are always fully covered.
    function invariant_seniorSolvency() public view {
        assertGe(curve.totalAssets(), _senior());
    }

    /// @notice Invariant 2 exactly as in the SPEC: assets cover principal plus every unclaimed fee. Tydro's
    ///         rounding dust is booked against fee buckets the moment it happens, so no tolerance is needed.
    function invariant_fullSolvency() public view {
        assertGe(curve.totalAssets(), _senior() + curve.protocolFees());
    }

    /// @notice Invariant 1, end to end: every taxed and harvested unit sits in exactly one bucket, was paid out,
    ///         or was booked as Tydro rounding dust (`feeRoundingLoss`). (Migration moves the utility reserve into
    ///         the pool and adds the 2% fee; that step has its own tests in KrakMigration.t.sol.)
    function invariant_taxAndYieldFullyAccounted() public view {
        if (curve.migrated()) return;
        assertEq(
            curve.creatorFees() + handler.ghostCreatorPaid() + curve.protocolFees() + handler.ghostProtocolPaid()
                + curve.utilityReserve() + curve.feeRoundingLoss(),
            handler.ghostTax() + handler.ghostYield()
        );
    }

    /// @notice x * y never drops below k, so the principal always covers a full sell-back.
    function invariant_productNeverShrinks() public view {
        if (curve.migrated()) return; // reserves now live in the v4 pool
        uint256 vq = curve.virtualQuoteReserve();
        uint256 vt = curve.VIRTUAL_TOKEN_RESERVE();
        assertGe((vq + curve.principal()) * (vt - curve.tokensSold()), vq * vt);
    }

    /// @notice No tokens are created or lost: what is outside the curve equals `tokensSold`.
    function invariant_tokensConserved() public view {
        uint256 outside;
        for (uint256 i; i < handler.actorCount(); ++i) outside += token.balanceOf(handler.actors(i));
        assertEq(outside, curve.tokensSold());
        if (!curve.migrated()) assertEq(token.balanceOf(address(curve)) + outside, token.totalSupply());
        else assertEq(token.balanceOf(address(curve)), 0);
    }

    /// @notice After any sequence, once Tydro is liquid again, every holder can sell everything back.
    function afterInvariant() public {
        if (curve.graduated()) return;
        handler.repayAll();
        handler.setPaused(false);
        for (uint256 i; i < handler.actorCount(); ++i) {
            address a = handler.actors(i);
            uint256 bal = token.balanceOf(a);
            if (bal == 0) continue;
            (uint256 out,) = curve.quoteSell(bal);
            if (out == 0) continue; // dust worth less than one quote unit
            vm.startPrank(a);
            token.approve(address(curve), bal);
            curve.sell(bal, 0);
            vm.stopPrank();
        }
        assertGe(curve.totalAssets(), _senior() + curve.protocolFees());
    }
}
