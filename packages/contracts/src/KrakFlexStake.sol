// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IKrakFactory} from "./interfaces/IKrakFactory.sol";
import {IKrakFlexStake} from "./interfaces/IKrakV4Migrator.sol";

interface IKrakHookPools {
    function poolOf(address token) external view returns (bytes32);
}

interface IKrakHookPayout {
    function payStakerReward(address to, uint256 amount) external returns (uint256 paid);
}

/// @title KrakFlexStake
/// @notice Flexible staking for every KrakINK token that trades in a Uniswap v4 pool (graduated curve coins and
///         Direct coins): stakers share the 0.5% tax of every swap of that token, paid in USDC. No lock, no
///         penalty: unstake any amount at any time.
/// @dev One contract for all tokens. Rewards use the usual accumulated-reward-per-share accounting; the USDC
///      itself stays in the hook (as ERC-6909 claims in the PoolManager) until a staker claims it.
///      `unstake` touches nothing but this contract's books and the staked token (a plain KrakToken), so no
///      outside contract can make it fail (SPEC invariant 4). Rewards earned while nobody is staked wait in
///      `queued` and go to the stakers present at the next reward.
contract KrakFlexStake is IKrakFlexStake, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    uint256 internal constant ACC = 1e30;

    struct Pool {
        uint256 totalStaked;
        uint256 accPerShare;
        uint256 queued;
    }

    struct Position {
        uint256 amount;
        uint256 debt;
        uint256 owed;
    }

    IKrakFactory public immutable factory;
    address public immutable deployer;
    /// @notice The KrakV4Hook (set once): the only reward source.
    address public hook;

    mapping(address token => Pool) public pools;
    mapping(address token => mapping(address user => Position)) public positions;

    event Staked(address indexed token, address indexed user, uint256 amount);
    event Unstaked(address indexed token, address indexed user, uint256 amount);
    event RewardClaimed(address indexed token, address indexed user, uint256 amount);
    event RewardNotified(address indexed token, uint256 amount, uint256 distributed);

    error NotDeployer();
    error AlreadySet();
    error NotHook();
    error NotMigrated(address token);
    error ZeroAmount();
    error InsufficientStake(uint256 staked, uint256 requested);

    constructor(IKrakFactory factory_) {
        factory = factory_;
        deployer = msg.sender;
    }

    /// @notice One-time wiring: the hook's address depends on this contract's address.
    function setHook(address hook_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (hook != address(0)) revert AlreadySet();
        if (hook_ == address(0)) revert NotHook();
        hook = hook_;
    }

    /// @notice Stakes `amount` of a KrakINK token that has its Uniswap v4 pool (a migrated curve or a Direct
    ///         launch). The hook registers a pool only for those, in the same transaction that creates it.
    function stake(address token, uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        if (IKrakHookPools(hook).poolOf(token) == bytes32(0)) revert NotMigrated(token);
        Pool storage p = pools[token];
        Position storage pos = positions[token][msg.sender];
        _settle(p, pos);
        pos.amount += amount;
        p.totalStaked += amount;
        pos.debt = Math.mulDiv(pos.amount, p.accPerShare, ACC);
        IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
        emit Staked(token, msg.sender, amount);
    }

    /// @notice Unstakes `amount` at any time. Rewards earned so far stay claimable.
    function unstake(address token, uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        Pool storage p = pools[token];
        Position storage pos = positions[token][msg.sender];
        if (amount > pos.amount) revert InsufficientStake(pos.amount, amount);
        _settle(p, pos);
        pos.amount -= amount;
        p.totalStaked -= amount;
        pos.debt = Math.mulDiv(pos.amount, p.accPerShare, ACC);
        IERC20(token).safeTransfer(msg.sender, amount);
        emit Unstaked(token, msg.sender, amount);
    }

    /// @notice Pays the caller's accrued USDC reward for `token`.
    function claim(address token) external nonReentrant returns (uint256 amount) {
        Pool storage p = pools[token];
        Position storage pos = positions[token][msg.sender];
        _settle(p, pos);
        amount = pos.owed;
        if (amount == 0) return 0;
        pos.owed = 0;
        amount = IKrakHookPayout(hook).payStakerReward(msg.sender, amount);
        emit RewardClaimed(token, msg.sender, amount);
    }

    /// @inheritdoc IKrakFlexStake
    /// @dev Called by the hook inside a swap; plain bookkeeping, no token movement.
    function notifyReward(address token, uint256 amount) external {
        if (msg.sender != hook) revert NotHook();
        Pool storage p = pools[token];
        uint256 total = amount + p.queued;
        if (p.totalStaked == 0) {
            p.queued = total;
            emit RewardNotified(token, amount, 0);
            return;
        }
        p.queued = 0;
        p.accPerShare += Math.mulDiv(total, ACC, p.totalStaked);
        emit RewardNotified(token, amount, total);
    }

    /// @notice Reward `user` can claim now for `token`.
    function pending(address token, address user) external view returns (uint256) {
        Pool storage p = pools[token];
        Position storage pos = positions[token][user];
        return pos.owed + Math.mulDiv(pos.amount, p.accPerShare, ACC) - pos.debt;
    }

    function _settle(Pool storage p, Position storage pos) internal {
        uint256 accrued = Math.mulDiv(pos.amount, p.accPerShare, ACC);
        if (accrued > pos.debt) pos.owed += accrued - pos.debt;
        pos.debt = accrued;
    }
}
