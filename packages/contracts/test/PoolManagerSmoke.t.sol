// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "v4-core/src/PoolManager.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {MockUSDe} from "../src/mocks/MockUSDe.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";

/// @notice Fase 0 setup check: the real Uniswap v4 PoolManager (v4-core v4.0.0) builds and runs locally,
///         so later phases test KrakV4Migrator/KrakV4Hook against the actual contract instead of a mock.
contract PoolManagerSmokeTest is Test {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    uint160 constant SQRT_PRICE_1_1 = 79228162514264337593543950336;

    function test_initializeTokenUsdePool() public {
        IPoolManager manager = new PoolManager(address(this));
        MockUSDe usde = new MockUSDe();
        MockERC20 token = new MockERC20("Test Launch", "TEST", 18);

        (address c0, address c1) =
            address(usde) < address(token) ? (address(usde), address(token)) : (address(token), address(usde));
        PoolKey memory key = PoolKey({
            currency0: Currency.wrap(c0),
            currency1: Currency.wrap(c1),
            fee: 3000,
            tickSpacing: 60,
            hooks: IHooks(address(0))
        });

        int24 tick = manager.initialize(key, SQRT_PRICE_1_1);

        (uint160 sqrtPriceX96, int24 slotTick,,) = manager.getSlot0(key.toId());
        assertEq(tick, 0);
        assertEq(slotTick, 0);
        assertEq(sqrtPriceX96, SQRT_PRICE_1_1);
    }
}
