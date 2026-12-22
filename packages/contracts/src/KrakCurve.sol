// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IKrakCurve} from "./interfaces/IKrakCurve.sol";
import {IKrakFactory} from "./interfaces/IKrakFactory.sol";
import {ITydroPool} from "./interfaces/ITydroPool.sol";
import {IKrakV4Migrator} from "./interfaces/IKrakV4Migrator.sol";
import {KrakTax} from "./libraries/KrakTax.sol";
import {KrakYieldAdapter} from "./KrakYieldAdapter.sol";

/// @title KrakCurve
/// @notice Bonding curve for one KrakINK token. Constant product x * y = k on virtual reserves, priced in the
///         quote asset (USDC in the MVP). Every buy and sell pays the 3/3 tax in the quote asset; the idle
///         reserve earns yield in Tydro. When all 800M curve tokens are sold the curve graduates and, in the
///         same transaction, migrates to a Uniswap v4 pool with permanently locked liquidity.
/// @dev Deployed as an EIP-1167 clone by KrakFactory and initialised in the same transaction.
///
///      Reserves: quote side = virtualQuoteReserve + principal, token side = VIRTUAL_TOKEN_RESERVE - tokensSold.
///      Rounding always keeps quoteSide * tokenSide >= k, so `principal` always covers selling every
///      circulating token back (SPEC invariant 2). The 200M migration tokens never enter the curve math.
///
///      Liabilities: principal + creatorFees + protocolFees + utilityReserve, and totalAssets() never falls
///      below them (SPEC invariant 2). Tydro rounds 0-2 units against depositors per supply/withdraw; each
///      such loss is measured and booked at once: protocol fees first, then the payout that triggered the
///      withdrawal, then the utility reserve. Traders' principal is never used to cover it.
contract KrakCurve is IKrakCurve, KrakYieldAdapter, Initializable, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    /// @notice Token supply sold on the curve.
    uint256 public constant CURVE_SUPPLY = 800_000_000e18;
    /// @notice Token supply kept for the Uniswap v4 pool at graduation.
    uint256 public constant MIGRATION_SUPPLY = 200_000_000e18;
    /// @notice Virtual token reserve. With 800M sold out of 1,074M, the graduation price puts the 200M
    ///         migration tokens against ~98% of the raised quote, so the v4 pool opens at the curve's last price.
    uint256 public constant VIRTUAL_TOKEN_RESERVE = 1_074_000_000e18;
    /// @notice Migration fee: 2% of the raised principal, to the protocol (SPEC section 8).
    uint256 public constant MIGRATION_FEE_BPS = 200;

    /// @notice Factory that created this curve.
    IKrakFactory public factory;
    /// @notice The token traded on this curve.
    IERC20 public token;
    /// @notice Receives the 1.5% creator tax and the 20% yield bonus.
    address public creator;
    /// @notice Quote raised when the curve sells out (e.g. 50,000 USDC).
    uint256 public graduationThreshold;
    /// @notice Virtual quote reserve, set so that selling CURVE_SUPPLY raises `graduationThreshold`.
    uint256 public virtualQuoteReserve;
    /// @notice Smallest buy in quote units (anti-dust).
    uint256 public minTrade;

    /// @notice Quote owed to token holders if they all sell back (net of tax).
    uint256 public principal;
    /// @notice Curve tokens currently outside the curve.
    uint256 public tokensSold;
    /// @notice Unclaimed creator tax + yield bonus.
    uint256 public creatorFees;
    /// @notice Unclaimed protocol tax + yield share (junior claim, see contract notes).
    uint256 public protocolFees;
    /// @notice 0.5% utility tax + 70% of yield, reserved for the v4 liquidity boost at graduation.
    uint256 public utilityReserve;
    /// @notice True once CURVE_SUPPLY is sold; trading on the curve stops.
    bool public graduated;
    /// @notice Total Tydro rounding dust taken from fee buckets or fee payouts (transparency counter).
    uint256 public feeRoundingLoss;
    /// @notice Uniswap v4 migrator that receives the liquidity at graduation.
    address public migrator;
    /// @notice True once the liquidity sits in the v4 pool.
    bool public migrated;

    event RoundingLoss(uint256 fromProtocol, uint256 fromPayout, uint256 fromUtility);

    error OnlyFactory();
    error OnlyCreator();
    error CurveGraduated();
    error BelowMinTrade(uint256 amount, uint256 minTrade);
    error ZeroOutput();
    error Slippage(uint256 out, uint256 minOut);
    error SellExceedsSold(uint256 amount, uint256 sold);
    error ZeroAddress();
    error BadSupply(uint256 balance);
    error NotGraduated();
    error AlreadyMigrated();
    error OnlySelf();

    modifier onlyFactory() {
        if (msg.sender != address(factory)) revert OnlyFactory();
        _;
    }

    constructor() {
        _disableInitializers();
    }

    /// @notice Sets up a freshly cloned curve. Called once by the factory in the launch transaction.
    /// @param token_ The new token; its whole supply must already sit in this curve.
    /// @param creator_ Fee receiver.
    /// @param quote_ Quote asset (USDC).
    /// @param graduationThreshold_ Quote raised at sell-out, in quote units.
    /// @param minTrade_ Smallest buy, in quote units.
    /// @param pool_ Tydro pool (address(0) = no yield).
    /// @param migrator_ Uniswap v4 migrator.
    function initialize(
        IERC20 token_,
        address creator_,
        IERC20 quote_,
        uint256 graduationThreshold_,
        uint256 minTrade_,
        ITydroPool pool_,
        address migrator_
    ) external initializer {
        if (creator_ == address(0) || address(token_) == address(0) || migrator_ == address(0)) {
            revert ZeroAddress();
        }
        uint256 bal = token_.balanceOf(address(this));
        if (bal != CURVE_SUPPLY + MIGRATION_SUPPLY) revert BadSupply(bal);
        factory = IKrakFactory(msg.sender);
        token = token_;
        creator = creator_;
        graduationThreshold = graduationThreshold_;
        minTrade = minTrade_;
        migrator = migrator_;
        virtualQuoteReserve =
            Math.mulDiv(graduationThreshold_, VIRTUAL_TOKEN_RESERVE - CURVE_SUPPLY, CURVE_SUPPLY, Math.Rounding.Ceil);
        _initYield(quote_, pool_, minTrade_ * 100);
    }

    // ------------------------------------------------------------------ trading

    /// @inheritdoc IKrakCurve
    function buy(uint256 quoteAmount, uint256 minTokensOut) external nonReentrant returns (uint256) {
        return _buy(msg.sender, quoteAmount, minTokensOut);
    }

    /// @inheritdoc IKrakCurve
    function buyFor(address recipient, uint256 quoteAmount, uint256 minTokensOut)
        external
        nonReentrant
        returns (uint256)
    {
        if (recipient == address(0)) revert ZeroAddress();
        return _buy(recipient, quoteAmount, minTokensOut);
    }

    function _buy(address recipient, uint256 quoteAmount, uint256 minTokensOut) internal returns (uint256 out) {
        if (graduated) revert CurveGraduated();
        if (quoteAmount < minTrade) revert BelowMinTrade(quoteAmount, minTrade);
        (uint256 tokensOut, uint256 tax, uint256 used, uint256 net) = _previewBuy(quoteAmount);
        if (tokensOut == 0) revert ZeroOutput();
        if (tokensOut < minTokensOut) revert Slippage(tokensOut, minTokensOut);

        principal += net;
        tokensSold += tokensOut;
        _bookTax(tax);

        quoteAsset.safeTransferFrom(msg.sender, address(this), used);
        token.safeTransfer(recipient, tokensOut);
        emit Trade(msg.sender, recipient, true, used, tax, tokensOut, principal, tokensSold);

        if (tokensSold == CURVE_SUPPLY) {
            graduated = true;
            emit Graduated(principal, utilityReserve, block.timestamp);
            // Migrate in the same transaction. If that cannot happen right now (for example Tydro has no
            // liquidity to return), the buy still stands and anyone can call migrate() later. Running out of
            // gas is not such a reason: the buy reverts, so its gas estimate always includes the migration.
            uint256 gasBefore = gasleft();
            try this.migrateFromBuy() {}
            catch {
                _revertIfStarved(gasBefore);
            }
        } else {
            _afterInflow();
        }
        return tokensOut;
    }

    /// @inheritdoc IKrakCurve
    function sell(uint256 tokenAmount, uint256 minQuoteOut) external nonReentrant returns (uint256 out) {
        if (graduated) revert CurveGraduated();
        if (tokenAmount > tokensSold) revert SellExceedsSold(tokenAmount, tokensSold);
        (uint256 gross, uint256 tax) = _previewSell(tokenAmount);
        out = gross - tax;
        if (out == 0) revert ZeroOutput();
        if (out < minQuoteOut) revert Slippage(out, minQuoteOut);

        principal -= gross;
        tokensSold -= tokenAmount;
        _bookTax(tax);

        token.safeTransferFrom(msg.sender, address(this), tokenAmount);
        out = _bearLoss(_ensureLiquid(out), out, false);
        if (out == 0) revert ZeroOutput();
        if (out < minQuoteOut) revert Slippage(out, minQuoteOut);
        quoteAsset.safeTransfer(msg.sender, out);
        emit Trade(msg.sender, msg.sender, false, gross, tax, tokenAmount, principal, tokensSold);
    }

    // ------------------------------------------------------------------ migration

    /// @notice Moves a graduated curve into its Uniswap v4 pool: pulls the reserve out of Tydro, keeps the 2%
    ///         migration fee for the protocol, and sends the rest of the principal plus the utility reserve
    ///         (LP boost) with the 200M migration tokens to the migrator, which locks the liquidity forever.
    /// @dev Permissionless and one-shot (`migrated` is set before any external call). Creator and protocol
    ///      fees stay in this curve and remain claimable.
    function migrate() external nonReentrant returns (bytes32) {
        return _migrate();
    }

    /// @notice Same as migrate(), for the graduating buy's own attempt (which already holds the reentrancy lock
    ///         and must be able to catch a failure). Only callable by this curve itself.
    function migrateFromBuy() external returns (bytes32) {
        if (msg.sender != address(this)) revert OnlySelf();
        return _migrate();
    }

    function _migrate() internal returns (bytes32 poolId) {
        if (!graduated) revert NotGraduated();
        if (migrated) revert AlreadyMigrated();
        migrated = true;
        _withdrawAllStrict();

        uint256 fee = principal * MIGRATION_FEE_BPS / KrakTax.BPS;
        uint256 toPool = principal - fee + utilityReserve;
        protocolFees += fee;
        principal = 0;
        utilityReserve = 0;

        address m = migrator;
        quoteAsset.safeTransfer(m, toPool);
        token.safeTransfer(m, MIGRATION_SUPPLY);
        uint128 liquidity;
        (poolId, liquidity) = IKrakV4Migrator(m).migrate(token, toPool, MIGRATION_SUPPLY);
        emit Migrated(poolId, toPool, fee, liquidity);
    }

    // ------------------------------------------------------------------ fees and yield

    /// @inheritdoc IKrakCurve
    function harvestYield() external nonReentrant returns (uint256 yieldHarvested) {
        uint256 assets = totalAssets();
        uint256 owed = _liabilities();
        if (assets <= owed) return 0;
        yieldHarvested = assets - owed;
        (uint256 toUtility, uint256 toCreator, uint256 toProtocol) = KrakTax.splitYield(yieldHarvested);
        utilityReserve += toUtility;
        creatorFees += toCreator;
        protocolFees += toProtocol;
        emit YieldHarvested(yieldHarvested, toUtility, toCreator, toProtocol);
    }

    /// @inheritdoc IKrakCurve
    function claimCreatorFees() external nonReentrant returns (uint256 amount) {
        if (msg.sender != creator) revert OnlyCreator();
        amount = creatorFees;
        if (amount == 0) return 0;
        creatorFees = 0;
        amount = _bearLoss(_ensureLiquid(amount), amount, true);
        if (amount != 0) quoteAsset.safeTransfer(msg.sender, amount);
        emit CreatorFeesClaimed(msg.sender, amount);
    }

    /// @inheritdoc IKrakCurve
    /// @dev Pays at most what is left after every senior claim (principal, creator, utility).
    function claimProtocolFees() external nonReentrant returns (uint256 amount) {
        amount = claimableProtocolFees();
        if (amount == 0) return 0;
        protocolFees -= amount;
        address to = factory.treasury();
        amount = _bearLoss(_ensureLiquid(amount), amount, true);
        if (amount != 0) quoteAsset.safeTransfer(to, amount);
        emit ProtocolFeesClaimed(to, amount);
    }

    /// @notice Moves the creator role (and future fee claims) to `newCreator`. Only the current creator.
    function setCreator(address newCreator) external {
        if (msg.sender != creator) revert OnlyCreator();
        if (newCreator == address(0)) revert ZeroAddress();
        emit CreatorChanged(creator, newCreator);
        creator = newCreator;
    }

    /// @notice Emergency: stop using Tydro for this curve and pull the deposit back. Only via the factory owner.
    function emergencyExitYield() external nonReentrant onlyFactory returns (uint256) {
        return _exitYield();
    }

    // ------------------------------------------------------------------ views

    /// @inheritdoc IKrakCurve
    function quoteBuy(uint256 quoteAmount) external view returns (uint256 tokensOut, uint256 tax, uint256 quoteUsed) {
        if (graduated) return (0, 0, 0);
        (tokensOut, tax, quoteUsed,) = _previewBuy(quoteAmount);
    }

    /// @inheritdoc IKrakCurve
    function quoteSell(uint256 tokenAmount) external view returns (uint256 quoteOut, uint256 tax) {
        if (graduated || tokenAmount > tokensSold) return (0, 0);
        uint256 gross;
        (gross, tax) = _previewSell(tokenAmount);
        quoteOut = gross - tax;
    }

    /// @notice Spot price: quote units per 1e18 token units (one whole token).
    function spotPrice() external view returns (uint256) {
        (uint256 q, uint256 t) = _reserves();
        return Math.mulDiv(q, 1e18, t);
    }

    /// @notice Sell-out progress in basis points (10,000 = graduated).
    function progressBps() external view returns (uint256) {
        return tokensSold * 10_000 / CURVE_SUPPLY;
    }

    /// @notice Protocol fees payable right now (after every senior claim is covered).
    function claimableProtocolFees() public view returns (uint256) {
        uint256 assets = totalAssets();
        uint256 senior = principal + creatorFees + utilityReserve;
        if (assets <= senior) return 0;
        return Math.min(protocolFees, assets - senior);
    }

    // ------------------------------------------------------------------ internals

    function _k() internal view returns (uint256) {
        return virtualQuoteReserve * VIRTUAL_TOKEN_RESERVE;
    }

    function _reserves() internal view returns (uint256 q, uint256 t) {
        q = virtualQuoteReserve + principal;
        t = VIRTUAL_TOKEN_RESERVE - tokensSold;
    }

    /// @dev Tokens out rounds down; the new token reserve rounds up, so k never shrinks. The buy that would
    ///      pass the sell-out point is filled exactly to it and only the quote it needs is pulled.
    function _previewBuy(uint256 quoteAmount)
        internal
        view
        returns (uint256 tokensOut, uint256 tax, uint256 used, uint256 net)
    {
        (uint256 q, uint256 t) = _reserves();
        uint256 k = _k();
        used = quoteAmount;
        tax = KrakTax.taxOf(used);
        net = used - tax;
        tokensOut = t - Math.mulDiv(k, 1, q + net, Math.Rounding.Ceil);

        uint256 remaining = CURVE_SUPPLY - tokensSold;
        if (tokensOut >= remaining) {
            tokensOut = remaining;
            // After a sell the quote side can carry up to one token-side unit of rounding surplus, so it may
            // already cover the sell-out point when only dust is left: then nothing more is owed.
            uint256 qNeeded = Math.mulDiv(k, 1, t - remaining, Math.Rounding.Ceil);
            uint256 netNeeded = qNeeded > q ? qNeeded - q : 0;
            used = KrakTax.grossForNet(netNeeded);
            tax = KrakTax.taxOf(used);
            net = used - tax;
        }
    }

    /// @dev Quote out rounds down via the rounded-up new quote reserve.
    function _previewSell(uint256 tokenAmount) internal view returns (uint256 gross, uint256 tax) {
        (uint256 q, uint256 t) = _reserves();
        gross = q - Math.mulDiv(_k(), 1, t + tokenAmount, Math.Rounding.Ceil);
        tax = KrakTax.taxOf(gross);
    }

    function _bookTax(uint256 tax) internal {
        (uint256 c, uint256 p, uint256 u) = KrakTax.split(tax);
        creatorFees += c;
        protocolFees += p;
        utilityReserve += u;
    }

    /// @dev Books a Tydro rounding loss: protocol fees first, then the payout that caused it, then the utility
    ///      reserve. Returns the reduced payout.
    function _bearLoss(uint256 loss, uint256 payout, bool payoutIsFee) internal returns (uint256) {
        if (loss == 0) return payout;
        uint256 fromProtocol = Math.min(loss, protocolFees);
        protocolFees -= fromProtocol;
        loss -= fromProtocol;
        uint256 fromPayout = Math.min(loss, payout);
        payout -= fromPayout;
        loss -= fromPayout;
        uint256 fromUtility = Math.min(loss, utilityReserve);
        utilityReserve -= fromUtility;
        feeRoundingLoss += fromProtocol + fromUtility + (payoutIsFee ? fromPayout : 0);
        emit RoundingLoss(fromProtocol, fromPayout, fromUtility);
        return payout;
    }

    function _onRoundingLoss(uint256 loss) internal override {
        _bearLoss(loss, 0, false);
    }

    function _liabilities() internal view override returns (uint256) {
        return principal + creatorFees + protocolFees + utilityReserve;
    }

    function _yieldPaused() internal view override returns (bool) {
        return factory.yieldPaused();
    }
}
