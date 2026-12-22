// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IKrakFactory
/// @notice 1-click launch: deploys a KrakToken and its KrakCurve in one transaction, with an optional dev-buy.
/// @dev MVP quote asset is USDC (owner decision 2026-12-20, Fase 0). xStocks pairing is postponed to V2,
///      so the blueprint's `PairType`/`xStockAsset` fields are not part of the MVP interface.
interface IKrakFactory {
    struct LaunchParams {
        string name;
        string symbol;
        string metadataURI;
        /// Optional dev-buy in the quote asset (0 = none), executed in the same transaction.
        uint256 initialBuyAmount;
    }

    event TokenLaunched(
        address indexed token,
        address indexed curve,
        address indexed creator,
        string name,
        string symbol,
        string metadataURI,
        uint256 initialBuyAmount,
        uint256 timestamp
    );

    /// @notice Launches a token and its curve; the caller becomes the creator.
    function launchToken(LaunchParams calldata params) external returns (address token, address curve);

    /// @notice Receiver of protocol fees.
    function treasury() external view returns (address);

    /// @notice When true, curves stop moving new reserves into Tydro (existing deposits stay withdrawable).
    function yieldPaused() external view returns (bool);

    /// @notice Curve of `token` (address(0) if not launched here).
    function curveOf(address token) external view returns (address);

    /// @notice True for every curve this factory created.
    function isCurve(address curve) external view returns (bool);
}
