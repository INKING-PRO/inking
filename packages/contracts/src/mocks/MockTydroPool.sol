// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ITydroPool} from "../interfaces/ITydroPool.sol";

/// @title MockAToken
/// @notice Test-only interest-bearing receipt, modelled on an Aave v3 aToken: balances are stored scaled
///         and grow with `liquidityIndex`. Transfers are not supported (KrakINK never moves aTokens).
/// @dev Rounding is deliberately against the holder (mint rounds down, burn rounds up), like a real pool
///      can, so KrakINK's solvency tests see 1-wei losses instead of an idealised 1:1 receipt.
contract MockAToken {
    uint256 internal constant RAY = 1e27;

    /// @notice The pool allowed to mint, burn and move the index.
    address public immutable POOL;
    /// @notice The underlying asset (same name as the Aave getter).
    address public immutable UNDERLYING_ASSET_ADDRESS;
    /// @notice Decimals, equal to the underlying's.
    uint8 public immutable decimals;
    string public name;
    string public symbol;

    /// @notice Underlying per scaled unit, in ray (1e27). Only grows.
    uint256 public liquidityIndex = RAY;
    /// @notice Scaled balance per holder.
    mapping(address => uint256) public scaledBalanceOf;
    /// @notice Sum of all scaled balances.
    uint256 public scaledTotalSupply;

    error OnlyPool();
    error ZeroScaledAmount();
    error IndexDecrease();

    modifier onlyPool() {
        if (msg.sender != POOL) revert OnlyPool();
        _;
    }

    /// @param underlying The asset this receipt tracks.
    /// @param decimals_ The underlying's decimals.
    /// @param name_ Receipt name.
    /// @param symbol_ Receipt symbol.
    constructor(address underlying, uint8 decimals_, string memory name_, string memory symbol_) {
        POOL = msg.sender;
        UNDERLYING_ASSET_ADDRESS = underlying;
        decimals = decimals_;
        name = name_;
        symbol = symbol_;
    }

    /// @notice Current underlying-denominated balance of `user` (rounded down).
    function balanceOf(address user) public view returns (uint256) {
        return Math.mulDiv(scaledBalanceOf[user], liquidityIndex, RAY);
    }

    /// @notice Current underlying-denominated total supply (rounded down).
    function totalSupply() public view returns (uint256) {
        return Math.mulDiv(scaledTotalSupply, liquidityIndex, RAY);
    }

    /// @notice Mints a receipt worth `amount` underlying to `to` (scaled amount rounded down).
    function mint(address to, uint256 amount) external onlyPool {
        uint256 scaled = Math.mulDiv(amount, RAY, liquidityIndex);
        if (scaled == 0) revert ZeroScaledAmount();
        scaledBalanceOf[to] += scaled;
        scaledTotalSupply += scaled;
    }

    /// @notice Burns a receipt worth `amount` underlying from `from` (scaled amount rounded up).
    /// @dev Burning the holder's whole balance clears the scaled balance exactly, leaving no dust.
    function burn(address from, uint256 amount) external onlyPool {
        uint256 scaled = amount == balanceOf(from)
            ? scaledBalanceOf[from]
            : Math.mulDiv(amount, RAY, liquidityIndex, Math.Rounding.Ceil);
        scaledBalanceOf[from] -= scaled; // reverts on underflow
        scaledTotalSupply -= scaled;
    }

    /// @notice Moves the index up. Only the pool, only upwards.
    function setLiquidityIndex(uint256 newIndex) external onlyPool {
        if (newIndex < liquidityIndex) revert IndexDecrease();
        liquidityIndex = newIndex;
    }
}

/// @title MockTydroPool
/// @notice Test-only stand-in for the Tydro (Aave v3) lending pool, used until the real Ink addresses are
///         confirmed. Implements `ITydroPool` plus admin knobs that reproduce the risks in SPEC section 12:
///         interest accrual, a liquidity crunch (funds lent out), a paused reserve and a supply cap.
/// @dev The pool holds the underlying itself. Yield is only ever created by depositing real underlying
///      (`accrueYield`), so the pool can never owe more than it holds unless the admin lends funds out.
contract MockTydroPool is ITydroPool {
    using SafeERC20 for IERC20;

    uint256 internal constant RAY = 1e27;

    struct Reserve {
        MockAToken aToken;
        bool paused;
        uint256 supplyCap; // in underlying units; 0 = no cap
        uint256 lentOut; // underlying moved out by simulateBorrow
    }

    /// @notice Account allowed to use the admin knobs (the deployer).
    address public immutable admin;
    mapping(address asset => Reserve) internal _reserves;

    event ReserveListed(address indexed asset, address aToken);
    event YieldAccrued(address indexed asset, uint256 amount, uint256 newIndex);

    error OnlyAdmin();
    error ReserveNotListed(address asset);
    error ReserveAlreadyListed(address asset);
    error ReservePaused(address asset);
    error SupplyCapExceeded(uint256 cap, uint256 wouldBe);
    error InsufficientLiquidity(uint256 available, uint256 requested);
    error NothingToAccrueOn();
    error RepayTooLarge(uint256 lentOut, uint256 amount);

    modifier onlyAdmin() {
        if (msg.sender != admin) revert OnlyAdmin();
        _;
    }

    constructor() {
        admin = msg.sender;
    }

    // ------------------------------------------------------------------ ITydroPool

    /// @inheritdoc ITydroPool
    function supply(address asset, uint256 amount, address onBehalfOf, uint16) external {
        Reserve storage r = _listed(asset);
        if (r.paused) revert ReservePaused(asset);
        if (r.supplyCap != 0) {
            uint256 wouldBe = r.aToken.totalSupply() + amount;
            if (wouldBe > r.supplyCap) revert SupplyCapExceeded(r.supplyCap, wouldBe);
        }
        IERC20(asset).safeTransferFrom(msg.sender, address(this), amount);
        r.aToken.mint(onBehalfOf, amount);
    }

    /// @inheritdoc ITydroPool
    function withdraw(address asset, uint256 amount, address to) external returns (uint256) {
        Reserve storage r = _listed(asset);
        if (r.paused) revert ReservePaused(asset);
        if (amount == type(uint256).max) amount = r.aToken.balanceOf(msg.sender);
        uint256 available = IERC20(asset).balanceOf(address(this));
        if (amount > available) revert InsufficientLiquidity(available, amount);
        r.aToken.burn(msg.sender, amount);
        IERC20(asset).safeTransfer(to, amount);
        return amount;
    }

    /// @inheritdoc ITydroPool
    function getReserveAToken(address asset) external view returns (address) {
        return address(_reserves[asset].aToken);
    }

    // ------------------------------------------------------------------ views (mock only)

    /// @notice Underlying that can be withdrawn right now.
    function availableLiquidity(address asset) external view returns (uint256) {
        return IERC20(asset).balanceOf(address(this));
    }

    /// @notice Underlying currently lent out by `simulateBorrow`.
    function lentOut(address asset) external view returns (uint256) {
        return _reserves[asset].lentOut;
    }

    // ------------------------------------------------------------------ test knobs

    /// @notice Lists `asset` and deploys its receipt token.
    function listReserve(address asset, uint8 decimals_) external onlyAdmin returns (address aToken) {
        if (address(_reserves[asset].aToken) != address(0)) revert ReserveAlreadyListed(asset);
        MockAToken t = new MockAToken(asset, decimals_, "Tydro Mock aToken", "aMOCK");
        _reserves[asset].aToken = t;
        emit ReserveListed(asset, address(t));
        return address(t);
    }

    /// @notice Pulls `amount` underlying from the caller and spreads it over all suppliers as interest.
    /// @dev The index is rounded down, so the pool always keeps at least what it owes.
    function accrueYield(address asset, uint256 amount) external {
        Reserve storage r = _listed(asset);
        uint256 scaledTotal = r.aToken.scaledTotalSupply();
        if (scaledTotal == 0) revert NothingToAccrueOn();
        IERC20(asset).safeTransferFrom(msg.sender, address(this), amount);
        uint256 newIndex = r.aToken.liquidityIndex() + Math.mulDiv(amount, RAY, scaledTotal);
        r.aToken.setLiquidityIndex(newIndex);
        emit YieldAccrued(asset, amount, newIndex);
    }

    /// @notice Pauses or unpauses supply and withdraw for `asset`.
    function setReservePaused(address asset, bool paused) external onlyAdmin {
        _listed(asset).paused = paused;
    }

    /// @notice Sets the supply cap for `asset` in underlying units (0 = no cap).
    function setSupplyCap(address asset, uint256 cap) external onlyAdmin {
        _listed(asset).supplyCap = cap;
    }

    /// @notice Simulates borrowers taking `amount` of liquidity out (high utilisation).
    function simulateBorrow(address asset, uint256 amount, address borrower) external onlyAdmin {
        Reserve storage r = _listed(asset);
        r.lentOut += amount;
        IERC20(asset).safeTransfer(borrower, amount);
    }

    /// @notice Simulates borrowers repaying `amount`; pulled from the caller.
    function simulateRepay(address asset, uint256 amount) external {
        Reserve storage r = _listed(asset);
        if (amount > r.lentOut) revert RepayTooLarge(r.lentOut, amount);
        r.lentOut -= amount;
        IERC20(asset).safeTransferFrom(msg.sender, address(this), amount);
    }

    function _listed(address asset) internal view returns (Reserve storage r) {
        r = _reserves[asset];
        if (address(r.aToken) == address(0)) revert ReserveNotListed(asset);
    }
}
