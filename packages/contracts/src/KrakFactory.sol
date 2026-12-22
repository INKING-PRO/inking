// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IKrakFactory} from "./interfaces/IKrakFactory.sol";
import {ITydroPool} from "./interfaces/ITydroPool.sol";
import {KrakToken} from "./KrakToken.sol";
import {KrakCurve} from "./KrakCurve.sol";

/// @title KrakFactory
/// @notice 1-click launch on Ink: one transaction deploys a KrakToken, clones a KrakCurve, hands the whole
///         supply to the curve and (optionally) executes the creator's dev-buy, visible on-chain.
/// @dev The owner (a Safe multisig before mainnet) sets parameters for FUTURE launches and can stop or unwind
///      Tydro usage. It cannot move user funds, change a live curve's math, or pause trading.
contract KrakFactory is IKrakFactory, Ownable2Step, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    uint256 public constant MAX_NAME_BYTES = 32;
    uint256 public constant MAX_SYMBOL_BYTES = 12;
    uint256 public constant MAX_URI_BYTES = 512;
    /// @notice Largest dev-buy at launch: 5% of supply (owner decision after Fase 1). Later buys are open to all.
    uint256 public constant MAX_DEV_BUY_TOKENS = 50_000_000e18;

    /// @notice Quote asset of every curve (USDC in the MVP).
    IERC20 public immutable quoteAsset;
    /// @notice 10 ** quote decimals, used for parameter bounds.
    uint256 public immutable quoteUnit;
    /// @notice KrakCurve implementation that every launch clones.
    address public immutable curveImplementation;
    /// @notice Uniswap v4 migrator every curve hands its liquidity to at graduation.
    address public immutable migrator;

    /// @inheritdoc IKrakFactory
    address public treasury;
    /// @notice Tydro pool for new curves (address(0) = new curves earn no yield).
    ITydroPool public tydroPool;
    /// @notice Quote raised when a new curve sells out.
    uint256 public graduationThreshold;
    /// @notice Smallest buy on new curves.
    uint256 public minTrade;
    /// @notice Anti-spam launch fee in the quote asset, paid to the treasury (0 = free).
    uint256 public launchFee;
    /// @inheritdoc IKrakFactory
    bool public yieldPaused;

    /// @notice Curve of each launched token.
    mapping(address token => address curve) public curveOf;
    /// @notice True for every curve this factory created.
    mapping(address curve => bool) public isCurve;
    /// @notice Number of launches.
    uint256 public launchCount;

    event TreasuryUpdated(address indexed treasury);
    event TydroPoolUpdated(address indexed pool);
    event GraduationThresholdUpdated(uint256 threshold);
    event MinTradeUpdated(uint256 minTrade);
    event LaunchFeeUpdated(uint256 fee);
    event YieldPausedUpdated(bool paused);

    error ZeroAddress();
    error BadName();
    error BadSymbol();
    error BadURI();
    error OutOfBounds(uint256 value, uint256 min, uint256 max);
    error NotACurve(address curve);
    error DevBuyTooLarge(uint256 tokens, uint256 max);

    /// @param quote Quote asset (USDC on Ink).
    /// @param curveImpl Deployed KrakCurve implementation.
    /// @param treasury_ Receiver of protocol fees.
    /// @param pool Tydro pool (address(0) = no yield).
    /// @param threshold Graduation threshold in quote units (e.g. 50_000e6).
    /// @param minTrade_ Smallest buy in quote units (e.g. 1e6).
    /// @param owner_ Admin (Safe multisig on mainnet).
    /// @param migrator_ KrakV4Migrator.
    constructor(
        IERC20 quote,
        address curveImpl,
        address treasury_,
        ITydroPool pool,
        uint256 threshold,
        uint256 minTrade_,
        address owner_,
        address migrator_
    ) Ownable(owner_) {
        if (address(quote) == address(0) || curveImpl == address(0) || migrator_ == address(0)) {
            revert ZeroAddress();
        }
        quoteAsset = quote;
        migrator = migrator_;
        quoteUnit = 10 ** IERC20Metadata(address(quote)).decimals();
        curveImplementation = curveImpl;
        _setTreasury(treasury_);
        tydroPool = pool;
        emit TydroPoolUpdated(address(pool));
        _setMinTrade(minTrade_);
        _setGraduationThreshold(threshold);
    }

    // ------------------------------------------------------------------ launch

    /// @inheritdoc IKrakFactory
    function launchToken(LaunchParams calldata p) external nonReentrant returns (address token, address curve) {
        uint256 nameLen = bytes(p.name).length;
        uint256 symbolLen = bytes(p.symbol).length;
        if (nameLen == 0 || nameLen > MAX_NAME_BYTES) revert BadName();
        if (symbolLen == 0 || symbolLen > MAX_SYMBOL_BYTES) revert BadSymbol();
        if (bytes(p.metadataURI).length > MAX_URI_BYTES) revert BadURI();

        if (launchFee != 0) quoteAsset.safeTransferFrom(msg.sender, treasury, launchFee);

        curve = Clones.clone(curveImplementation);
        token = address(new KrakToken(p.name, p.symbol, p.metadataURI, curve));
        curveOf[token] = curve;
        isCurve[curve] = true;
        unchecked {
            ++launchCount;
        }
        KrakCurve(curve)
            .initialize(IERC20(token), msg.sender, quoteAsset, graduationThreshold, minTrade, tydroPool, migrator);

        emit TokenLaunched(
            token, curve, msg.sender, p.name, p.symbol, p.metadataURI, p.initialBuyAmount, block.timestamp
        );

        if (p.initialBuyAmount != 0) _devBuy(KrakCurve(curve), p.initialBuyAmount);
    }

    /// @dev Pulls the dev-buy from the creator, buys for the creator, refunds anything the curve did not use.
    ///      Capped at MAX_DEV_BUY_TOKENS (5% of supply, about 860 USDC at the default curve).
    function _devBuy(KrakCurve curve, uint256 amount) internal {
        uint256 before = quoteAsset.balanceOf(address(this));
        quoteAsset.safeTransferFrom(msg.sender, address(this), amount);
        quoteAsset.forceApprove(address(curve), amount);
        // Same transaction as the curve's creation: nothing can front-run it.
        uint256 tokens = curve.buyFor(msg.sender, amount, 0);
        if (tokens > MAX_DEV_BUY_TOKENS) revert DevBuyTooLarge(tokens, MAX_DEV_BUY_TOKENS);
        quoteAsset.forceApprove(address(curve), 0);
        uint256 left = quoteAsset.balanceOf(address(this)) - before;
        if (left != 0) quoteAsset.safeTransfer(msg.sender, left);
    }

    // ------------------------------------------------------------------ admin (future launches only)

    /// @notice Sets the protocol fee receiver (applies to every curve's next protocol-fee claim).
    function setTreasury(address treasury_) external onlyOwner {
        _setTreasury(treasury_);
    }

    /// @notice Sets the Tydro pool for future launches (address(0) = no yield). Live curves keep theirs.
    function setTydroPool(ITydroPool pool) external onlyOwner {
        tydroPool = pool;
        emit TydroPoolUpdated(address(pool));
    }

    /// @notice Sets the graduation threshold for future launches (1,000 to 100,000,000 quote).
    function setGraduationThreshold(uint256 threshold) external onlyOwner {
        _setGraduationThreshold(threshold);
    }

    /// @notice Sets the smallest buy for future launches (0.01 to 1,000 quote).
    function setMinTrade(uint256 minTrade_) external onlyOwner {
        _setMinTrade(minTrade_);
    }

    /// @notice Sets the anti-spam launch fee (0 to 100 quote).
    function setLaunchFee(uint256 fee) external onlyOwner {
        if (fee > 100 * quoteUnit) revert OutOfBounds(fee, 0, 100 * quoteUnit);
        launchFee = fee;
        emit LaunchFeeUpdated(fee);
    }

    /// @notice Stops (or resumes) new Tydro deposits on every curve. Existing deposits stay withdrawable.
    function setYieldPaused(bool paused) external onlyOwner {
        yieldPaused = paused;
        emit YieldPausedUpdated(paused);
    }

    /// @notice Emergency: pulls a curve's Tydro deposit back into the curve and stops yield there for good.
    /// @dev Funds only move from Tydro to the curve itself; nothing reaches the owner.
    function emergencyExitYield(address curve) external onlyOwner returns (uint256) {
        if (!isCurve[curve]) revert NotACurve(curve);
        return KrakCurve(curve).emergencyExitYield();
    }

    function _setTreasury(address treasury_) internal {
        if (treasury_ == address(0)) revert ZeroAddress();
        treasury = treasury_;
        emit TreasuryUpdated(treasury_);
    }

    function _setGraduationThreshold(uint256 threshold) internal {
        uint256 lo = 1_000 * quoteUnit;
        uint256 hi = 100_000_000 * quoteUnit;
        if (threshold < lo || threshold > hi) revert OutOfBounds(threshold, lo, hi);
        graduationThreshold = threshold;
        emit GraduationThresholdUpdated(threshold);
    }

    function _setMinTrade(uint256 minTrade_) internal {
        uint256 lo = quoteUnit / 100;
        uint256 hi = 1_000 * quoteUnit;
        if (minTrade_ < lo || minTrade_ == 0 || minTrade_ > hi) revert OutOfBounds(minTrade_, lo, hi);
        minTrade = minTrade_;
        emit MinTradeUpdated(minTrade_);
    }
}
