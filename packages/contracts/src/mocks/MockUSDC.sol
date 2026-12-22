// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MockERC20} from "./MockERC20.sol";

/// @title MockUSDC
/// @notice Test stand-in for native USDC on Ink (6 decimals), the MVP quote asset.
contract MockUSDC is MockERC20 {
    constructor() MockERC20("USDC", "USDC", 6) {}
}
