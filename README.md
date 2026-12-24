<p align="center">
  <img src="brand/inking-icon-512.png" width="96" alt="INKING" />
</p>

<h1 align="center">INKING</h1>

<p align="center">
  <b>The launchpad on Ink that pays creators on every trade, in USDC.</b><br />
  <a href="https://inking.pro">inking.pro</a> ·
  <a href="https://inking.pro/docs">Docs</a> ·
  <a href="https://inking.pro/launch">Launch a coin</a> ·
  <a href="https://x.com/inkinggtech">X @inkinggtech</a> ·
  <a href="mailto:dev@inking.pro">dev@inking.pro</a>
</p>

<p align="center">
  <img alt="Network: Ink mainnet" src="https://img.shields.io/badge/network-Ink%20mainnet%20(57073)-7132f5" />
  <img alt="Quote asset: USDC" src="https://img.shields.io/badge/quote-USDC-2775ca" />
  <img alt="Uniswap v4" src="https://img.shields.io/badge/DEX-Uniswap%20v4-ff007a" />
  <img alt="License: all rights reserved" src="https://img.shields.io/badge/license-all%20rights%20reserved-555" />
</p>

---

INKING is a coin launchpad on [Ink](https://inkonchain.com). A coin trades from the moment it exists, either on a price
curve backed by USDC or straight in a Uniswap v4 pool. Every buy and every sell pays **3% in USDC**, and half of that goes
to whoever launched the coin, from the very first trade.

## How it works

| | |
| --- | --- |
| **Launch** | One transaction creates the coin and opens its market. No launch fee. Fixed supply of 1,000,000,000; nobody can mint more. The creator may buy up to 5% in the same transaction. |
| **Curve launch** | 800M coins sell on a constant-product curve priced in USDC. 90% of the USDC behind the curve is lent on Tydro (Ink's lending market) and earns interest. When the crown target is raised, the coin is **crowned**: its liquidity moves to a Uniswap v4 pool, locked for good. |
| **Direct launch** | The whole supply goes straight into a Uniswap v4 pool at an opening market cap of $3K, $5K (default) or $10K. Tradable in any Uniswap app from the first block. |
| **Fee (3%, USDC)** | 1.5% creator · 1.0% INKING · 0.5% stakers. Same split on the curve and on Uniswap (taken by our v4 hook). No transfer tax on the coin itself. |
| **Staking** | Every coin with a Uniswap pool gets a staking pool. Stakers share 0.5% of every swap in USDC. No lock, unstake any time. |
| **Reserve interest** | Curve coins only: 70% to the coin's Uniswap liquidity at the crown, 20% to the creator, 10% to INKING. |
| **Pay with ETH** | Buyers can pay in ETH; it is swapped to USDC on Uniswap v4's native ETH/USDC pool first. Payouts always arrive in USDC. |

The crown target for new Curve launches is set on the factory (`graduationThreshold`); it is **$10,000** today. A coin
keeps the target it launched with. At the crown, 2% of the USDC raised goes to INKING.

Full details: **[inking.pro/docs](https://inking.pro/docs)**.

## Contracts on Ink mainnet (chain 57073)

All INKING contracts are source-verified on [Blockscout](https://explorer.inkonchain.com) and Sourcify.

| Contract | Address |
| --- | --- |
| Factory (Curve launches) | [`0x3ae9e233C5ec4AdDe013efC443466549624906ab`](https://explorer.inkonchain.com/address/0x3ae9e233C5ec4AdDe013efC443466549624906ab) |
| Direct launcher ($3K / $5K / $10K, since 2026-12-24) | [`0x3f42C47E2D8aeA58dE395aD82e1bD6c71f887f44`](https://explorer.inkonchain.com/address/0x3f42C47E2D8aeA58dE395aD82e1bD6c71f887f44) |
| Uniswap v4 hook for those Direct coins | [`0x1dda0c4F2091b705adc13Be5f28ac8f6Fee0a0CC`](https://explorer.inkonchain.com/address/0x1dda0c4F2091b705adc13Be5f28ac8f6Fee0a0CC) |
| Staking for those Direct coins | [`0xca08a52F9F709EA22Cd36f623D30b2c866788359`](https://explorer.inkonchain.com/address/0xca08a52F9F709EA22Cd36f623D30b2c866788359) |
| First Direct launcher ($10K / $15K / $25K, 2026-12-22 to 12-24) | [`0xFe1b64A244b2d0D1fc8cb32006B4af14cA2d75fE`](https://explorer.inkonchain.com/address/0xFe1b64A244b2d0D1fc8cb32006B4af14cA2d75fE) |
| Uniswap v4 hook (crowned coins and the first Direct coins) | [`0xFa7cBAD08de0DA97AF515c06a5A0Cd7e8d6BA0cc`](https://explorer.inkonchain.com/address/0xFa7cBAD08de0DA97AF515c06a5A0Cd7e8d6BA0cc) |
| Staking (crowned coins and the first Direct coins) | [`0x8a9b6138340dFBcE690A53A40DFcB1Ab129BA86a`](https://explorer.inkonchain.com/address/0x8a9b6138340dFBcE690A53A40DFcB1Ab129BA86a) |
| Migrator (moves a crowned coin to Uniswap) | [`0xC3763afFb556fB472e09F23630f5Cf67671ab8B8`](https://explorer.inkonchain.com/address/0xC3763afFb556fB472e09F23630f5Cf67671ab8B8) |
| Curve template | [`0x271e78C877a1847c26F31845F72A0e86f63f6a48`](https://explorer.inkonchain.com/address/0x271e78C877a1847c26F31845F72A0e86f63f6a48) |

Official Ink contracts used: USDC `0x2D270e6886d130D724215A266106e6832161EAEd`, Uniswap v4 PoolManager
`0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32`, Tydro pool `0x2816cf15F6d2A220E789aA011D5EE4eB6c47FEbA`.
The same list is in [`packages/contracts/deployments/57073.json`](packages/contracts/deployments/57073.json). The second Direct
stack (`direct2`, script `DeployDirectV2.s.sol`) uses the same factory and treasury; coins launched before it keep
trading, paying and staking through the first hook and staking contract.

## Repository

```
packages/contracts   Solidity (Foundry): factory, curve, token, Direct launcher, v4 hook, migrator, staking, Tydro adapter, tests
packages/shared      Addresses, ABIs and curve maths shared by the web app, the indexer and the scripts
apps/web             The INKING site (Next.js 16, wagmi, viem)
apps/indexer         Event indexer and API for coins, trades and candles (Ponder + PostgreSQL)
scripts              Fork deploy, end-to-end test on a fork of Ink, on-chain deployment checks
brand                Logo and icon files
```

### Run it locally

Needs Node 22 and [Foundry](https://getfoundry.sh).

```bash
npm install
bash scripts/setup-libs.sh        # Solidity libraries at pinned versions
npm run contracts:test            # Foundry tests
npm run check:deployment          # reads the live contracts on Ink and checks their settings
npm run dev                       # the web app on http://localhost:5000
```

Copy `.env.example` to `.env` first. The web app can run on sample data (`NEXT_PUBLIC_INKING_SAMPLE=1`) without an
indexer.

## Security

The contracts were checked by the team (unit and fuzz tests, an end-to-end run on a fork of Ink, Slither and Aderyn),
**not by an outside audit firm**. See [SECURITY.md](SECURITY.md) to report a problem.

Coins launched on INKING are made by anyone. Most will lose value. Nothing here is investment advice.

## License

Copyright © 2026 INKING. All rights reserved. The code is public so anyone can read and check it; it is not open source.
See [LICENSE](LICENSE).

## Links

- Website: [inking.pro](https://inking.pro)
- Docs: [inking.pro/docs](https://inking.pro/docs)
- X: [@inkinggtech](https://x.com/inkinggtech)
- GitHub: [github.com/INKING-PRO](https://github.com/INKING-PRO)
- Email: [dev@inking.pro](mailto:dev@inking.pro)
