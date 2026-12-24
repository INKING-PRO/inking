// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {IKrakFactory} from "../src/interfaces/IKrakFactory.sol";
import {IKrakFlexStake} from "../src/interfaces/IKrakV4Migrator.sol";
import {KrakFactory} from "../src/KrakFactory.sol";
import {KrakV4Hook} from "../src/KrakV4Hook.sol";
import {KrakFlexStake} from "../src/KrakFlexStake.sol";
import {KrakDirectLauncher} from "../src/KrakDirectLauncher.sol";

/// @notice Adds a second Direct stack (launcher + hook + staking) to an existing KrakINK deployment, beside the
///         first one. Used on Ink mainnet on 2026-12-24 to offer 3,000 / 5,000 / 10,000 opening market caps: the first
///         launcher's tiers are fixed in its code and its hook only accepts pools from it, so a new launcher needs
///         its own hook, and that hook its own staking contract. Everything else stays: the factory (Curve launches,
///         treasury, launch fee, name limits), the migrator and the first hook (crowned Curve coins), and the coins
///         already launched, which keep trading and paying through the first hook.
///
///   Env:
///     KRAK_FACTORY      the existing KrakFactory (required)
///     KRAK_POOL_MANAGER Uniswap v4 manager  default 0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32 (Ink mainnet)
///     KRAK_OUT          JSON path           default: deployments/<chainid>-direct2.json
///
///   The new hook has no migrator (address 0): only the new launcher can create pools with it.
contract DeployDirectV2 is Script {
    uint160 constant HOOK_FLAGS = Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG
        | Hooks.BEFORE_SWAP_RETURNS_DELTA_FLAG | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG;

    function run() external {
        KrakFactory factory = KrakFactory(vm.envAddress("KRAK_FACTORY"));
        IPoolManager pm =
            IPoolManager(vm.envOr("KRAK_POOL_MANAGER", address(0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32)));
        require(address(factory).code.length != 0, "factory has no code");
        require(address(pm).code.length != 0, "pool manager has no code");
        require(CREATE2_FACTORY.code.length != 0, "deterministic deployer missing");
        IERC20 quote = factory.quoteAsset();

        vm.startBroadcast();
        uint256 startBlock = block.number;

        KrakFlexStake stake = new KrakFlexStake(IKrakFactory(address(factory)));
        KrakDirectLauncher direct = new KrakDirectLauncher(pm, quote, factory);

        bytes memory args = abi.encode(
            pm, quote, IKrakFlexStake(address(stake)), address(0), IKrakFactory(address(factory)), address(direct)
        );
        (bytes32 salt, address expected) =
            _mineSalt(keccak256(abi.encodePacked(type(KrakV4Hook).creationCode, args)));
        KrakV4Hook hook = new KrakV4Hook{salt: salt}(
            pm, quote, IKrakFlexStake(address(stake)), address(0), IKrakFactory(address(factory)), address(direct)
        );
        require(address(hook) == expected, "hook address mismatch");

        stake.setHook(address(hook));
        direct.initialize(hook);
        vm.stopBroadcast();

        string memory o = "direct2";
        vm.serializeUint(o, "startBlock", startBlock);
        vm.serializeAddress(o, "stake", address(stake));
        vm.serializeAddress(o, "hook", address(hook));
        string memory json = vm.serializeAddress(o, "directLauncher", address(direct));
        string memory path =
            vm.envOr("KRAK_OUT", string.concat("deployments/", vm.toString(block.chainid), "-direct2.json"));
        vm.writeJson(json, path);

        console2.log("KrakDirect v2 ", address(direct));
        console2.log("KrakV4Hook v2 ", address(hook));
        console2.log("KrakFlexStake2", address(stake));
        console2.log("written       ", path);
    }

    /// @dev First salt whose CREATE2 address carries exactly the hook flags in its low 14 bits.
    function _mineSalt(bytes32 initHash) internal pure returns (bytes32 salt, address addr) {
        for (uint256 i; i < 1_000_000; ++i) {
            salt = bytes32(i);
            addr = vm.computeCreate2Address(salt, initHash, CREATE2_FACTORY);
            if (uint160(addr) & Hooks.ALL_HOOK_MASK == HOOK_FLAGS) return (salt, addr);
        }
        revert("no salt found");
    }
}
