// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {KrakTax} from "../src/libraries/KrakTax.sol";

/// @notice SPEC invariant 1 (Tax Split Exactness) at the library level, plus protocol-favourable rounding.
contract KrakTaxTest is Test {
    function test_splitOfRoundNumbers() public pure {
        (uint256 c, uint256 p, uint256 u) = KrakTax.split(30e6); // tax on 1,000 USDC
        assertEq(c, 15e6);
        assertEq(p, 10e6);
        assertEq(u, 5e6);
        assertEq(KrakTax.taxOf(1_000e6), 30e6);
    }

    function testFuzz_splitIsExact(uint256 tax) public pure {
        tax = bound(tax, 0, type(uint128).max);
        (uint256 c, uint256 p, uint256 u) = KrakTax.split(tax);
        assertEq(c + p + u, tax, "parts must sum to the tax");
        assertEq(c, tax / 2);
        assertEq(p, tax / 3);
        assertLe(u, tax / 6 + 2); // utility only takes the rounding remainder on top of its 0.5%
    }

    function testFuzz_taxRoundsUp(uint256 amount) public pure {
        amount = bound(amount, 0, type(uint128).max);
        uint256 tax = KrakTax.taxOf(amount);
        assertGe(tax * 10_000, amount * 300, "never below 3%");
        if (tax > 0) assertLt((tax - 1) * 10_000, amount * 300, "at most 1 unit above 3%");
    }

    function testFuzz_yieldSplitIsExact(uint256 amount) public pure {
        amount = bound(amount, 0, type(uint128).max);
        (uint256 u, uint256 c, uint256 p) = KrakTax.splitYield(amount);
        assertEq(u + c + p, amount);
        assertEq(c, amount * 2_000 / 10_000);
        assertEq(p, amount * 1_000 / 10_000);
    }

    function testFuzz_grossForNetIsMinimal(uint256 net) public pure {
        net = bound(net, 0, type(uint112).max);
        uint256 g = KrakTax.grossForNet(net);
        assertGe(g - KrakTax.taxOf(g), net, "enough after tax");
        if (g > 0) assertLt((g - 1) - KrakTax.taxOf(g - 1), net, "smallest such gross");
    }
}
