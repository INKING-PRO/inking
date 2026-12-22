// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @title IKrakV4Migrator
/// @notice Turns a graduated curve into a Uniswap v4 TOKEN/USDC pool whose liquidity is locked forever.
interface IKrakV4Migrator {
    event PoolMigrated(
        address indexed token,
        bytes32 indexed poolId,
        uint160 sqrtPriceX96,
        uint128 liquidity,
        uint256 quoteUsed,
        uint256 tokensUsed
    );

    /// @notice Called by a graduated KrakCurve after it sent `quoteAmount` and `tokenAmount` to the migrator.
    /// @return poolId The new pool.
    /// @return liquidity Liquidity added (owned by the migrator, which has no way to remove it).
    function migrate(IERC20 token, uint256 quoteAmount, uint256 tokenAmount)
        external
        returns (bytes32 poolId, uint128 liquidity);
}

/// @title IKrakFlexStake
/// @notice What the v4 hook needs from the staking contract.
interface IKrakFlexStake {
    /// @notice The hook has sent `amount` quote to the staking contract for stakers of `token`.
    function notifyReward(address token, uint256 amount) external;
}
