# Security

## Reporting a problem

If you find a bug that could put user funds at risk, email **dev@inking.pro** with the subject `SECURITY`.
Please include the contract or page, what you found, and steps to reproduce it. Do not open a public issue for it,
and give us a reasonable time to fix it before you talk about it publicly.

For anything else (display bugs, wrong numbers on a page, ideas), a GitHub issue is fine.

## Scope

The contracts on Ink mainnet (chain 57073) listed in the [README](README.md#contracts-on-ink-mainnet-chain-57073)
and [`packages/contracts/deployments/57073.json`](packages/contracts/deployments/57073.json), and the site at
[inking.pro](https://inking.pro).

Out of scope: coins launched by users (anyone can launch one), and the third-party protocols INKING relies on
(Ink, USDC, Uniswap v4, Tydro).

## What has been checked

- Foundry unit and fuzz tests for the factory, curve, token, Direct launcher, v4 hook, migrator, staking and the
  Tydro adapter.
- An end-to-end run against a fork of Ink mainnet: Curve and Direct launches, buys and sells in USDC and ETH, the
  crown and the move to Uniswap v4, staking, and every claim.
- Static analysis with Slither and Aderyn. Findings were fixed or reviewed.
- Every deployed contract is source-verified on Blockscout and Sourcify, and `npm run check:deployment` reads the
  live contracts and checks their wiring and settings.

This is the team's own review. **No outside audit firm has audited INKING.**

## Owner powers

The factory owner can:

- change settings for **new** launches: crown target (1,000 to 100,000,000 USDC), smallest buy, launch fee (at most
  100 USDC, currently 0) and the Tydro pool. Coins already launched keep theirs;
- change the treasury address that receives INKING's fee share;
- pause new Tydro deposits, or in an emergency pull one curve's Tydro deposit back **into that curve**. Funds only move
  from Tydro to the curve; nothing reaches the owner.

The owner cannot mint coins, move users' coins or USDC, change a coin's fee split, or remove liquidity from a Uniswap
pool: that liquidity is locked for good.
