// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MockERC20} from "./MockERC20.sol";

/// @title MockUSDe
/// @notice Test stand-in for Ethena USDe (18 decimals). Used until the real Ink address is confirmed.
contract MockUSDe is MockERC20 {
    constructor() MockERC20("USDe", "USDe", 18) {}
}

/// @title MockUSDT0
/// @notice Test stand-in for USDT0 (6 decimals), so curve math is also tested with a 6-decimal quote asset.
contract MockUSDT0 is MockERC20 {
    constructor() MockERC20("USDT0", "USDT0", 6) {}
}
