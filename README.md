# StockGuard Base — Multiplier-Safe Agentic B20 Stock Treasury & Policy Vault

[![CI](https://github.com/TranDuy-eth/stockguard-base/actions/workflows/ci.yml/badge.svg)](https://github.com/TranDuy-eth/stockguard-base/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Network](https://img.shields.io/badge/network-Base%20mainnet%20(8453)-0052FF)
![Builder code](https://img.shields.io/badge/ERC--8021-bc__xqqwd4jb-0052FF)

**For judges:** [Judge guide (`JUDGES.md`)](JUDGES.md) · [Live app](https://stockguard-base.vercel.app) · [MCP server](https://stockguard-base.vercel.app/api/mcp) · [Agent card](https://stockguard-base.vercel.app/.well-known/agent.json)

Built for **Base Stocks Maxxing Season** — Track: **Agentic Stock Finance** (`https://www.base.org/stocksmaxxing`).

## Why StockGuard Base Exists
Autonomous portfolio and DeFi agents fail silently on Coinbase-issued **B20 Tokenized Stocks** on Base because:
1. **Corporate-Action Multipliers (`ERC-8056`):** `1 B20 token !== 1 underlying share`. For example, `SNDKc` (Sandisk) currently carries a live `uiMultiplier() = 8.00x`, while `NVDAc`, `GOOGLc`, and `AAPLc` carry dividend-adjusted multipliers (`1.0005x`, `1.0004x`). Naive 1:1 agent sizing miscalculates share exposure by up to 800%.
2. **Off-Hours Chainlink NAV Staleness:** Chainlink NAV feeds hold their last value outside market hours and during trading halts, risking stale-oracle arbitrage if an agent executes blindly.
3. **Compliance & Bounded Spend Caps:** Base Stocks Maxxing forbids enabling trading for US persons (`Section 6`), requiring explicit non-US jurisdiction gating and daily spend-cap guardrails.
4. **Base Agent Attribution (`ERC-8021`):** Every autonomous rebalance instruction appends our live registered Base Agent Builder Code (`bc_xqqwd4jb`) via `ox/erc8021`.

## Verified Live Integrations
- **Live Coinbase Tokenized Stocks API:** `https://api.coinbase.com/v1/tokenized-stocks` + `/nav-feeds` + `/chains`
- **Live Base Mainnet RPC (`8453`):** Reads `uiMultiplier()`, `totalSupply()`, and Chainlink AggregatorV3 `latestRoundData()` directly from Base contracts (`NVDAc`, `GOOGLc`, `METAc`, `SPCXc`, `TSLAc`, `AAPLc`, `SNDKc`, `MSTRc`)
- **Live Base Agent Builder Code (`ERC-8021`):** `bc_xqqwd4jb` registered via `POST https://api.base.dev/v1/agents/builder-codes` (`data/base-builder-code.json`)
- **Smart Contract Guardrail Vault:** [`contracts/StockGuardPolicyVault.sol`](contracts/StockGuardPolicyVault.sol)

## Quick Start & Tests
```bash
npm install
npm test        # 20 unit tests across ERC-8021, ERC-8056 math, 6 guardrails, and NL mandate solver
npm run build
npm run start
```
