// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @title KrakTax
/// @notice The 3/3 tax: 3.00% of every buy and every sell, taken in the quote asset, split
///         1.50% creator / 1.00% protocol / 0.50% utility (SPEC section 5.2 and 8).
/// @dev Rounding favours the protocol: the tax rounds up. The split is exact by construction: creator and
///      protocol round down and utility takes the remainder, so creator + protocol + utility == tax always
///      (SPEC invariant 1, "Tax Split Exactness") and no dust is ever stranded.
library KrakTax {
    uint256 internal constant BPS = 10_000;
    uint256 internal constant TOTAL_TAX_BPS = 300;
    uint256 internal constant CREATOR_TAX_BPS = 150;
    uint256 internal constant PROTOCOL_TAX_BPS = 100;
    uint256 internal constant UTILITY_TAX_BPS = 50;

    /// @notice Background yield split: 70% utility (LP boost), 20% creator bonus, 10% protocol.
    uint256 internal constant YIELD_UTILITY_BPS = 7_000;
    uint256 internal constant YIELD_CREATOR_BPS = 2_000;
    uint256 internal constant YIELD_PROTOCOL_BPS = 1_000;

    /// @notice Tax owed on a trade of `amount` quote units (3.00%, rounded up).
    function taxOf(uint256 amount) internal pure returns (uint256) {
        return Math.mulDiv(amount, TOTAL_TAX_BPS, BPS, Math.Rounding.Ceil);
    }

    /// @notice Tax on top of a net amount, so that tax is 3.00% of (net + tax), rounded up. Used when the swap
    ///         fixes the after-tax side (exact-output sells, exact-output buys on the v4 pool).
    function taxOnNet(uint256 net) internal pure returns (uint256) {
        return Math.mulDiv(net, TOTAL_TAX_BPS, BPS - TOTAL_TAX_BPS, Math.Rounding.Ceil);
    }

    /// @notice Splits a tax amount into the three buckets; the parts always sum to `tax`.
    function split(uint256 tax) internal pure returns (uint256 creator, uint256 protocol, uint256 utility) {
        creator = tax * CREATOR_TAX_BPS / TOTAL_TAX_BPS;
        protocol = tax * PROTOCOL_TAX_BPS / TOTAL_TAX_BPS;
        utility = tax - creator - protocol;
    }

    /// @notice Splits harvested yield 70/20/10; the parts always sum to `amount`.
    function splitYield(uint256 amount) internal pure returns (uint256 utility, uint256 creator, uint256 protocol) {
        creator = amount * YIELD_CREATOR_BPS / BPS;
        protocol = amount * YIELD_PROTOCOL_BPS / BPS;
        utility = amount - creator - protocol;
    }

    /// @notice Smallest gross amount whose after-tax part is at least `net`.
    /// @dev net(g) = g - taxOf(g) grows by 0 or 1 per unit of g, so the estimate is off by at most 2.
    function grossForNet(uint256 net) internal pure returns (uint256 gross) {
        gross = Math.mulDiv(net, BPS, BPS - TOTAL_TAX_BPS, Math.Rounding.Ceil);
        while (gross - taxOf(gross) < net) {
            unchecked {
                ++gross;
            }
        }
    }
}
