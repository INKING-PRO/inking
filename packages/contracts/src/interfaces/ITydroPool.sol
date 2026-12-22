// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ITydroPool
/// @notice The part of the Aave v3 `IPool` interface that KrakINK uses to park curve reserves in Tydro.
/// @dev Checked against Tydro on Ink mainnet in Fase 0 (Pool 0x2816…FEbA, POOL_REVISION 11, 2026-12-20):
///      `getReserveAToken` exists there, so the adapter can read the aToken from the pool instead of
///      trusting a constructor argument.
interface ITydroPool {
    /// @notice Supplies `amount` of `asset` and mints the matching aTokens to `onBehalfOf`.
    /// @dev Pulls `asset` from `msg.sender`, which must have approved the pool.
    /// @param asset The underlying token, e.g. USDe.
    /// @param amount Amount of `asset` to supply, in its own decimals.
    /// @param onBehalfOf Receiver of the aTokens.
    /// @param referralCode Aave referral code; 0 when unused.
    function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode) external;

    /// @notice Burns `msg.sender`'s aTokens and sends `amount` of `asset` to `to`.
    /// @dev `type(uint256).max` withdraws the caller's whole balance. Reverts when the pool lacks
    ///      liquidity (high utilisation) or the reserve is paused.
    /// @param asset The underlying token.
    /// @param amount Amount of `asset` to withdraw, or `type(uint256).max` for everything.
    /// @param to Receiver of the underlying.
    /// @return The amount actually withdrawn.
    function withdraw(address asset, uint256 amount, address to) external returns (uint256);

    /// @notice The aToken (interest-bearing receipt) of `asset`, or address(0) when it is not listed.
    function getReserveAToken(address asset) external view returns (address);
}
