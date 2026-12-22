// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IKrakCurve
/// @notice One bonding curve per KrakINK token. Constant product with virtual reserves; 3% tax on every buy
///         and sell, taken in the quote asset (USDC in the MVP) and split 1.5% / 1.0% / 0.5%.
interface IKrakCurve {
    /// @dev `quoteAmount` is the gross quote of the trade, tax included (buy: paid in; sell: before tax).
    event Trade(
        address indexed trader,
        address indexed recipient,
        bool isBuy,
        uint256 quoteAmount,
        uint256 tax,
        uint256 tokenAmount,
        uint256 principalAfter,
        uint256 tokensSoldAfter
    );
    event Graduated(uint256 principal, uint256 utilityReserve, uint256 timestamp);
    event Migrated(bytes32 indexed poolId, uint256 quoteToPool, uint256 migrationFee, uint128 liquidity);
    event CreatorFeesClaimed(address indexed creator, uint256 amount);
    event ProtocolFeesClaimed(address indexed treasury, uint256 amount);
    event YieldHarvested(uint256 total, uint256 toUtility, uint256 toCreator, uint256 toProtocol);
    event CreatorChanged(address indexed previousCreator, address indexed newCreator);

    /// @notice Buys tokens for the caller with `quoteAmount` (tax included).
    function buy(uint256 quoteAmount, uint256 minTokensOut) external returns (uint256 tokensOut);

    /// @notice Buys tokens for `recipient`, paid by the caller.
    function buyFor(address recipient, uint256 quoteAmount, uint256 minTokensOut) external returns (uint256 tokensOut);

    /// @notice Sells `tokenAmount` back to the curve; the caller receives the quote asset after tax.
    function sell(uint256 tokenAmount, uint256 minQuoteOut) external returns (uint256 quoteOut);

    /// @notice Moves a graduated curve into its Uniswap v4 pool (locked liquidity). Runs automatically in the
    ///         graduating buy; anyone can call it again if that attempt could not complete.
    function migrate() external returns (bytes32 poolId);

    /// @notice Books Tydro interest above all liabilities: 70% utility, 20% creator, 10% protocol.
    function harvestYield() external returns (uint256 yieldHarvested);

    /// @notice Pays the creator's accrued 1.5% tax and yield bonus.
    function claimCreatorFees() external returns (uint256 feesClaimed);

    /// @notice Pays accrued protocol fees to the factory treasury.
    function claimProtocolFees() external returns (uint256 feesClaimed);

    /// @notice Preview of a buy: tokens out, tax, and quote actually pulled (less than `quoteAmount` only
    ///         on the buy that completes the curve).
    function quoteBuy(uint256 quoteAmount) external view returns (uint256 tokensOut, uint256 tax, uint256 quoteUsed);

    /// @notice Preview of a sell: quote received after tax, and the tax.
    function quoteSell(uint256 tokenAmount) external view returns (uint256 quoteOut, uint256 tax);
}
