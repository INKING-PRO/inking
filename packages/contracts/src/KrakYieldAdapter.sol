// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ITydroPool} from "./interfaces/ITydroPool.sol";

/// @title KrakYieldAdapter
/// @notice Parks a curve's idle quote reserve in Tydro (Aave v3 on Ink) and pulls it back on demand.
///         A buffer of 10% of all liabilities stays in the curve, so most sells and claims need no Tydro call.
/// @dev Inherited by KrakCurve; every curve holds its own aTokens, so one curve's risk never touches another.
///      Tydro can never block a buy: a failed `supply` (paused reserve, supply cap reached) is caught and the
///      funds simply stay in the curve. Exits withdraw from Tydro only when the local buffer is short; if
///      Tydro cannot pay (liquidity crunch), the exit reverts with `LiquidityUnavailable` and smaller exits
///      that fit the buffer keep working (SPEC section 12).
abstract contract KrakYieldAdapter {
    using SafeERC20 for IERC20;

    uint256 internal constant BUFFER_BPS = 1_000; // 10% of liabilities stays local
    uint256 internal constant ADAPTER_BPS = 10_000;

    /// @notice The quote asset held by this curve (USDC in the MVP).
    IERC20 public quoteAsset;
    /// @notice The Tydro pool this curve supplies to (address(0) = no yield).
    ITydroPool public tydroPool;
    /// @notice Tydro's receipt token for `quoteAsset` (address(0) = no yield).
    IERC20 public aToken;
    /// @notice False once yield is switched off for this curve (no Tydro, or after an emergency exit).
    bool public yieldActive;
    /// @notice Smallest excess above the buffer that is worth a Tydro deposit.
    uint256 public rebalanceMin;

    event YieldSupplied(uint256 amount);
    event YieldSupplyFailed(uint256 amount);
    event YieldWithdrawn(uint256 amount);
    event YieldExited(uint256 amount);
    event YieldExitFailed(uint256 aTokenBalance);

    error LiquidityUnavailable(uint256 needed, uint256 local);
    /// @notice An inner call failed only because the transaction did not carry enough gas for it.
    error GasTooLow();

    /// @dev Every try/catch below treats a failure as "the other side said no" and carries on. A call that
    ///      failed only because it was starved of gas is not that: with more gas it would succeed. Without this
    ///      check a caller, or a wallet's gas estimate, could skip a step (the Tydro deposit, the move to
    ///      Uniswap) just by sending slightly too little gas.
    ///      A callee that fails on its own (paused reserve, no liquidity) stops early and hands back nearly all
    ///      the gas. One starved of gas leaves only the 1/64 each call level keeps back: about 1/64 per level of
    ///      the call tree, and the migration and Tydro's proxy go several levels deep. So "less than 1/8 of the
    ///      gas we had before the call is left" means starved; a real refusal leaves far more than that.
    function _revertIfStarved(uint256 gasBefore) internal view {
        if (gasleft() < gasBefore / 8) revert GasTooLow();
    }

    /// @dev Reads the aToken from the pool. Anything unexpected (no pool, asset not listed, call reverts)
    ///      leaves yield off instead of failing the launch.
    function _initYield(IERC20 quote, ITydroPool pool, uint256 rebalanceMin_) internal {
        quoteAsset = quote;
        rebalanceMin = rebalanceMin_;
        if (address(pool) == address(0)) return;
        uint256 gasBefore = gasleft();
        try pool.getReserveAToken(address(quote)) returns (address a) {
            if (a == address(0)) return;
            tydroPool = pool;
            aToken = IERC20(a);
            yieldActive = true;
        } catch {
            _revertIfStarved(gasBefore);
        }
    }

    /// @notice Everything the curve owns in the quote asset: local balance plus Tydro deposit with interest.
    function totalAssets() public view returns (uint256) {
        return quoteAsset.balanceOf(address(this)) + _aBalance();
    }

    /// @notice Quote asset deposited in Tydro (including interest).
    function tydroBalance() public view returns (uint256) {
        return _aBalance();
    }

    /// @dev Sum the curve owes (principal plus all fee buckets).
    function _liabilities() internal view virtual returns (uint256);

    /// @dev Global switch from the factory.
    function _yieldPaused() internal view virtual returns (bool);

    /// @dev Tydro rounds 0-2 units against depositors per supply/withdraw. The curve books that loss so the
    ///      ledger never claims more than the curve owns.
    function _onRoundingLoss(uint256 loss) internal virtual;

    function _aBalance() internal view returns (uint256) {
        IERC20 a = aToken;
        return address(a) == address(0) ? 0 : a.balanceOf(address(this));
    }

    function _bufferTarget() internal view returns (uint256) {
        return _liabilities() * BUFFER_BPS / ADAPTER_BPS;
    }

    /// @dev After quote comes in: move everything above the buffer into Tydro. Never reverts on Tydro failure.
    function _afterInflow() internal {
        if (!yieldActive || _yieldPaused()) return;
        uint256 local = quoteAsset.balanceOf(address(this));
        uint256 target = _bufferTarget();
        if (local <= target + rebalanceMin) return;
        uint256 amount = local - target;
        ITydroPool pool = tydroPool;
        uint256 before = totalAssets();
        quoteAsset.forceApprove(address(pool), amount);
        uint256 gasBefore = gasleft();
        try pool.supply(address(quoteAsset), amount, address(this), 0) {
            emit YieldSupplied(amount);
            _onRoundingLoss(_lossSince(before));
        } catch {
            _revertIfStarved(gasBefore);
            quoteAsset.forceApprove(address(pool), 0);
            emit YieldSupplyFailed(amount);
        }
    }

    /// @dev Before `needed` quote leaves: if the local balance is short, withdraw the shortfall plus a buffer
    ///      refill (capped by the deposit). Falls back to the bare shortfall, then reverts if Tydro cannot pay.
    /// @return loss Tydro rounding loss caused by the withdrawal; the caller decides who bears it.
    function _ensureLiquid(uint256 needed) internal returns (uint256 loss) {
        uint256 local = quoteAsset.balanceOf(address(this));
        if (local >= needed) return 0;
        uint256 deposit = _aBalance();
        uint256 shortfall = needed - local;
        if (deposit < shortfall) revert LiquidityUnavailable(needed, local);

        uint256 before = local + deposit;
        uint256 want = shortfall + _bufferTarget();
        if (!_tryWithdraw(want >= deposit ? type(uint256).max : want)) {
            if (!_tryWithdraw(shortfall == deposit ? type(uint256).max : shortfall)) {
                revert LiquidityUnavailable(needed, local);
            }
        }
        if (quoteAsset.balanceOf(address(this)) < needed) revert LiquidityUnavailable(needed, local);
        return _lossSince(before);
    }

    function _lossSince(uint256 before) private view returns (uint256) {
        uint256 nowAssets = totalAssets();
        return before > nowAssets ? before - nowAssets : 0;
    }

    function _tryWithdraw(uint256 amount) private returns (bool) {
        uint256 gasBefore = gasleft();
        try tydroPool.withdraw(address(quoteAsset), amount, address(this)) returns (uint256 got) {
            emit YieldWithdrawn(got);
            return true;
        } catch {
            _revertIfStarved(gasBefore);
            return false;
        }
    }

    /// @dev Migration: stop using Tydro and pull everything back; reverts if Tydro cannot pay right now.
    function _withdrawAllStrict() internal {
        yieldActive = false;
        if (_aBalance() == 0) return;
        uint256 before = totalAssets();
        uint256 got = tydroPool.withdraw(address(quoteAsset), type(uint256).max, address(this));
        emit YieldExited(got);
        _onRoundingLoss(_lossSince(before));
    }

    /// @dev Emergency: stop using Tydro for this curve and pull everything back. If Tydro cannot pay right
    ///      now the deposit stays (exits can still draw on it) and the call can be repeated later.
    function _exitYield() internal returns (uint256 amount) {
        yieldActive = false;
        uint256 deposit = _aBalance();
        if (deposit == 0) return 0;
        uint256 before = totalAssets();
        uint256 gasBefore = gasleft();
        try tydroPool.withdraw(address(quoteAsset), type(uint256).max, address(this)) returns (uint256 got) {
            emit YieldExited(got);
            _onRoundingLoss(_lossSince(before));
            return got;
        } catch {
            _revertIfStarved(gasBefore);
            emit YieldExitFailed(deposit);
            return 0;
        }
    }
}
