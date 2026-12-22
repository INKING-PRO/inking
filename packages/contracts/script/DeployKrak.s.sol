// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {ITydroPool} from "../src/interfaces/ITydroPool.sol";
import {IKrakFactory} from "../src/interfaces/IKrakFactory.sol";
import {IKrakFlexStake} from "../src/interfaces/IKrakV4Migrator.sol";
import {KrakCurve} from "../src/KrakCurve.sol";
import {KrakFactory} from "../src/KrakFactory.sol";
import {KrakV4Migrator} from "../src/KrakV4Migrator.sol";
import {KrakV4Hook} from "../src/KrakV4Hook.sol";
import {KrakFlexStake} from "../src/KrakFlexStake.sol";
import {KrakDirectLauncher} from "../src/KrakDirectLauncher.sol";

/// @notice Deploys the whole KrakINK stack. Same script for the local Ink fork and (later) Ink mainnet.
///
///   Env (defaults = official Ink mainnet addresses from packages/shared/src/addresses.ts):
///     KRAK_QUOTE        USDC                0x2D270e6886d130D724215A266106e6832161EAEd
///     KRAK_TYDRO_POOL   Tydro Pool          0x2816cf15F6d2A220E789aA011D5EE4eB6c47FEbA (0x0 = no yield)
///     KRAK_POOL_MANAGER Uniswap v4 manager  0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32
///     KRAK_OWNER        admin (Safe on mainnet)     default: the broadcaster (required on Ink mainnet)
///     KRAK_TREASURY     protocol fee receiver       default: the broadcaster (required on Ink mainnet)
///     KRAK_THRESHOLD    graduation, quote units     default: 50_000e6
///     KRAK_MIN_TRADE    smallest buy, quote units   default: 1e6
///     KRAK_OUT          deployment JSON path        default: deployments/<chainid>.json
///
///   The hook must live at an address whose low 14 bits equal its permission flags, so its CREATE2 salt is
///   mined here (Foundry deploys `new X{salt: s}` through the canonical deterministic deployer 0x4e59…956C).
contract DeployKrak is Script {
    uint160 constant HOOK_FLAGS = Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG
        | Hooks.BEFORE_SWAP_RETURNS_DELTA_FLAG | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG;
    uint256 constant INK_MAINNET = 57073;

    function run() external {
        IERC20 quote = IERC20(vm.envOr("KRAK_QUOTE", address(0x2D270e6886d130D724215A266106e6832161EAEd)));
        ITydroPool tydro = ITydroPool(vm.envOr("KRAK_TYDRO_POOL", address(0x2816cf15F6d2A220E789aA011D5EE4eB6c47FEbA)));
        IPoolManager pm =
            IPoolManager(vm.envOr("KRAK_POOL_MANAGER", address(0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32)));
        uint256 threshold = vm.envOr("KRAK_THRESHOLD", uint256(50_000e6));
        uint256 minTrade = vm.envOr("KRAK_MIN_TRADE", uint256(1e6));

        _preflight(quote, tydro, pm);

        vm.startBroadcast();
        (, address me,) = vm.readCallers();
        address owner = vm.envOr("KRAK_OWNER", me);
        address treasury = vm.envOr("KRAK_TREASURY", me);
        // On Ink mainnet the admin and the fee receiver must be named on purpose (a Safe), never the deploying wallet
        // by default.
        if (block.chainid == INK_MAINNET) {
            require(vm.envOr("KRAK_OWNER", address(0)) != address(0), "set KRAK_OWNER (the Safe) for mainnet");
            require(vm.envOr("KRAK_TREASURY", address(0)) != address(0), "set KRAK_TREASURY for mainnet");
        }
        uint256 startBlock = block.number;

        KrakCurve impl = new KrakCurve();
        KrakV4Migrator migrator = new KrakV4Migrator(pm, quote);
        KrakFactory factory =
            new KrakFactory(quote, address(impl), treasury, tydro, threshold, minTrade, owner, address(migrator));
        KrakFlexStake stake = new KrakFlexStake(IKrakFactory(address(factory)));
        KrakDirectLauncher direct = new KrakDirectLauncher(pm, quote, factory);

        bytes memory args = abi.encode(
            pm,
            quote,
            IKrakFlexStake(address(stake)),
            address(migrator),
            IKrakFactory(address(factory)),
            address(direct)
        );
        bytes32 initHash = keccak256(abi.encodePacked(type(KrakV4Hook).creationCode, args));
        (bytes32 salt, address expected) = _mineSalt(initHash);
        KrakV4Hook hook = new KrakV4Hook{salt: salt}(
            pm,
            quote,
            IKrakFlexStake(address(stake)),
            address(migrator),
            IKrakFactory(address(factory)),
            address(direct)
        );
        require(address(hook) == expected, "hook address mismatch");

        stake.setHook(address(hook));
        migrator.initialize(IKrakFactory(address(factory)), hook);
        direct.initialize(hook);
        vm.stopBroadcast();

        string memory o = "krak";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "startBlock", startBlock);
        vm.serializeAddress(o, "quote", address(quote));
        vm.serializeAddress(o, "tydroPool", address(tydro));
        vm.serializeAddress(o, "poolManager", address(pm));
        vm.serializeAddress(o, "curveImplementation", address(impl));
        vm.serializeAddress(o, "migrator", address(migrator));
        vm.serializeAddress(o, "stake", address(stake));
        vm.serializeAddress(o, "directLauncher", address(direct));
        vm.serializeAddress(o, "hook", address(hook));
        vm.serializeAddress(o, "owner", owner);
        vm.serializeAddress(o, "treasury", treasury);
        string memory json = vm.serializeAddress(o, "factory", address(factory));
        string memory path = vm.envOr("KRAK_OUT", string.concat("deployments/", vm.toString(block.chainid), ".json"));
        vm.writeJson(json, path);

        console2.log("KrakFactory   ", address(factory));
        console2.log("KrakV4Hook    ", address(hook));
        console2.log("KrakV4Migrator", address(migrator));
        console2.log("KrakFlexStake ", address(stake));
        console2.log("KrakDirect    ", address(direct));
        console2.log("written       ", path);
    }

    /// @dev Stops before any transaction if the chain is not what the stack expects: every external contract must
    ///      exist, the quote asset must have 6 decimals (prices and fees assume it), and the deterministic deployer
    ///      used for the hook's CREATE2 must be there.
    function _preflight(IERC20 quote, ITydroPool tydro, IPoolManager pm) internal view {
        require(address(quote).code.length != 0, "quote asset has no code");
        require(IERC20Metadata(address(quote)).decimals() == 6, "quote asset must have 6 decimals");
        require(address(pm).code.length != 0, "pool manager has no code");
        require(address(tydro) == address(0) || address(tydro).code.length != 0, "Tydro pool has no code");
        require(CREATE2_FACTORY.code.length != 0, "deterministic deployer missing");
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
