// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolManager} from "v4-core/src/PoolManager.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {MockUSDC} from "../../src/mocks/MockUSDC.sol";
import {MockTydroPool, MockAToken} from "../../src/mocks/MockTydroPool.sol";
import {ITydroPool} from "../../src/interfaces/ITydroPool.sol";
import {IKrakFactory} from "../../src/interfaces/IKrakFactory.sol";
import {IKrakFlexStake} from "../../src/interfaces/IKrakV4Migrator.sol";
import {KrakFactory} from "../../src/KrakFactory.sol";
import {KrakCurve} from "../../src/KrakCurve.sol";
import {KrakToken} from "../../src/KrakToken.sol";
import {KrakV4Migrator} from "../../src/KrakV4Migrator.sol";
import {KrakV4Hook} from "../../src/KrakV4Hook.sol";
import {KrakFlexStake} from "../../src/KrakFlexStake.sol";
import {KrakDirectLauncher} from "../../src/KrakDirectLauncher.sol";

/// @notice Full KrakINK stack on a local chain: mock USDC (6 decimals), mock Tydro listing USDC, the real
///         Uniswap v4 PoolManager (v4-core v4.0.0), migrator, hook (placed at an address carrying its flags),
///         flexible staking and factory with SPEC defaults (50,000 USDC graduation, 1 USDC min buy, no fee).
abstract contract KrakBase is Test {
    uint256 constant USDC = 1e6;
    uint256 constant THRESHOLD = 50_000 * USDC;
    uint256 constant MIN_TRADE = 1 * USDC;
    uint160 constant HOOK_FLAGS = Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG
        | Hooks.BEFORE_SWAP_RETURNS_DELTA_FLAG | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG;

    MockUSDC usdc;
    MockTydroPool tydro;
    MockAToken aUsdc;
    KrakCurve curveImpl;
    KrakFactory factory;
    IPoolManager manager;
    KrakV4Migrator migrator;
    KrakV4Hook hook;
    KrakFlexStake stake;
    KrakDirectLauncher direct;
    PoolSwapTest swapRouter;

    address admin = makeAddr("admin");
    address treasury = makeAddr("treasury");
    address creator = makeAddr("creator");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");

    function setUp() public virtual {
        usdc = new MockUSDC();
        tydro = _newTydro();
        aUsdc = MockAToken(tydro.getReserveAToken(address(usdc)));
        manager = new PoolManager(address(this));
        _deployKrak(IERC20(address(usdc)), ITydroPool(address(tydro)), manager);
        swapRouter = new PoolSwapTest(manager);
    }

    /// @dev Overridable so the invariant handler can own the Tydro mock's admin knobs.
    function _newTydro() internal virtual returns (MockTydroPool t) {
        t = new MockTydroPool();
        t.listReserve(address(usdc), 6);
    }

    /// @dev Deployment order used on mainnet too: migrator -> factory -> stake -> Direct launcher -> hook (flag
    ///      address) -> wiring.
    function _deployKrak(IERC20 quote, ITydroPool pool, IPoolManager pm) internal {
        curveImpl = new KrakCurve();
        migrator = new KrakV4Migrator(pm, quote);
        factory =
            new KrakFactory(quote, address(curveImpl), treasury, pool, THRESHOLD, MIN_TRADE, admin, address(migrator));
        stake = new KrakFlexStake(factory);
        direct = new KrakDirectLauncher(pm, quote, factory);
        address hookAddr =
            address(uint160(uint256(keccak256("krakink.hook"))) & ~uint160(Hooks.ALL_HOOK_MASK) | HOOK_FLAGS);
        deployCodeTo(
            "KrakV4Hook.sol:KrakV4Hook",
            abi.encode(
                pm,
                quote,
                IKrakFlexStake(address(stake)),
                address(migrator),
                IKrakFactory(address(factory)),
                address(direct)
            ),
            hookAddr
        );
        hook = KrakV4Hook(hookAddr);
        stake.setHook(hookAddr);
        migrator.initialize(factory, hook);
        direct.initialize(hook);
    }

    function _launch(address who, uint256 devBuy) internal returns (KrakToken token, KrakCurve curve) {
        if (devBuy != 0) {
            usdc.mint(who, devBuy);
            vm.prank(who);
            usdc.approve(address(factory), devBuy);
        }
        vm.prank(who);
        (address t, address c) = factory.launchToken(
            IKrakFactory.LaunchParams({
                name: "Test Launch", symbol: "TEST", metadataURI: "ipfs://meta", initialBuyAmount: devBuy
            })
        );
        return (KrakToken(t), KrakCurve(c));
    }

    function _buy(KrakCurve curve, address who, uint256 amount) internal returns (uint256 out) {
        usdc.mint(who, amount);
        vm.startPrank(who);
        usdc.approve(address(curve), amount);
        out = curve.buy(amount, 0);
        vm.stopPrank();
    }

    function _sell(KrakCurve curve, KrakToken token, address who, uint256 amount) internal returns (uint256 out) {
        vm.startPrank(who);
        token.approve(address(curve), amount);
        out = curve.sell(amount, 0);
        vm.stopPrank();
    }

    /// @dev Swaps on the graduated token's v4 pool. buy = USDC -> token. Returns what `who` paid and received.
    function _swap(KrakToken token, address who, bool buy, bool exactIn, uint256 amount)
        internal
        returns (uint256 paid, uint256 received)
    {
        PoolKey memory key = migrator.poolKeyFor(address(token));
        IERC20 quote = migrator.quoteAsset();
        bool quoteIs0 = Currency.unwrap(key.currency0) == address(quote);
        bool zeroForOne = buy == quoteIs0;
        vm.startPrank(who);
        quote.approve(address(swapRouter), type(uint256).max);
        token.approve(address(swapRouter), type(uint256).max);
        BalanceDelta d = swapRouter.swap(
            key,
            IPoolManager.SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: exactIn ? -int256(amount) : int256(amount),
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );
        vm.stopPrank();
        int128 inSide = zeroForOne ? d.amount0() : d.amount1();
        int128 outSide = zeroForOne ? d.amount1() : d.amount0();
        paid = uint256(uint128(-inSide));
        received = uint256(uint128(outSide));
    }

    /// @dev Launch and buy the whole curve: graduation + migration happen in that buy.
    function _graduate(address who) internal returns (KrakToken token, KrakCurve curve) {
        (token, curve) = _launch(creator, 0);
        _buy(curve, who, 100_000 * USDC);
    }

    /// @dev Senior liabilities: everything except the protocol's junior share.
    function _senior(KrakCurve curve) internal view returns (uint256) {
        return curve.principal() + curve.creatorFees() + curve.utilityReserve();
    }

    function _liabilities(KrakCurve curve) internal view returns (uint256) {
        return _senior(curve) + curve.protocolFees();
    }
}
