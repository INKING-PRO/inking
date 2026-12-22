// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title KrakToken
/// @notice The plain ERC-20 every KrakINK launch creates: fixed 1,000,000,000 supply (18 decimals), all minted
///         once to the token's curve. No owner, no mint, no transfer tax (the 3/3 tax is taken by the curve
///         and later the v4 hook, in the quote asset), so it works with every wallet, DEX and aggregator.
contract KrakToken is ERC20 {
    /// @notice Total supply, minted once in the constructor.
    uint256 public constant TOTAL_SUPPLY = 1_000_000_000e18;

    /// @notice The bonding curve that received the whole supply.
    address public immutable curve;

    /// @notice Off-chain metadata (image, description, links) chosen by the creator at launch.
    string public metadataURI;

    /// @param name_ Token name.
    /// @param symbol_ Token ticker.
    /// @param metadataURI_ Metadata link.
    /// @param curve_ Curve that receives the full supply.
    constructor(string memory name_, string memory symbol_, string memory metadataURI_, address curve_)
        ERC20(name_, symbol_)
    {
        curve = curve_;
        metadataURI = metadataURI_;
        _mint(curve_, TOTAL_SUPPLY);
    }
}
