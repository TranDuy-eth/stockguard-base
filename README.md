# StockGuard Base — Multiplier-Safe Agentic B20 Stock Treasury & Policy Vault

[![CI](https://github.com/TranDuy-eth/stockguard-base/actions/workflows/ci.yml/badge.svg)](https://github.com/TranDuy-eth/stockguard-base/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Network](https://img.shields.io/badge/network-Base%20mainnet%20(8453)-0052FF)
![Builder code](https://img.shields.io/badge/ERC--8021-bc__xqqwd4jb-0052FF)

**For judges:** [Demo video (80s on X)](https://x.com/FPTUmuonnam/status/2131403167799861480) · [Live app](https://stockguard-base.vercel.app) · [Proof ledger (`/proof`)](https://stockguard-base.vercel.app/proof) · [Judge guide (`JUDGES.md`)](JUDGES.md) · [MCP server](https://stockguard-base.vercel.app/api/mcp) · [Agent card](https://stockguard-base.vercel.app/.well-known/agent.json) · [llms.txt](https://stockguard-base.vercel.app/llms.txt)

[![Watch the 80s StockGuard Base live mainnet demo](docs/demo-thumbnail.png)](https://x.com/FPTUmuonnam/status/2131403167799861480)

*80-second live Base Mainnet walkthrough on [X (@FPTUmuonnam)](https://x.com/FPTUmuonnam/status/2131403167799861480): live `SNDKc` 8.0x sizing, `/proof` RPC event verification, `MultiplierDriftExceeded` revert vs. safe pass, and live wallet self-proof tx [`0xe6d1c4d6…7d55`](https://basescan.org/tx/0xe6d1c4d69a25fe0bc3b07244d8a9853f8990320c70aae15d531bfc1408c07d55) (Block `69,052,013`).*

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
- **Smart Contract Guardrail Vault:** deployed and source-verified on Base mainnet at [`0xfbA2022A3773258c5048f26E3d56Df8e3E7FA60a`](https://basescan.org/address/0xfbA2022A3773258c5048f26E3d56Df8e3E7FA60a#code), source in [`contracts/StockGuardPolicyVault.sol`](contracts/StockGuardPolicyVault.sol)

## Run locally

```bash
npm install
npm run typecheck
npm test        # 60+ deterministic offline tests
npm run build
npm run start
```

Open `http://localhost:3000` and choose **Live Proofs**. The ledger at `/proof` shows the vault's live owner and agent policy, all nine recorded transactions, and four historical revert proofs. Select **Verify Live on Base RPC** beside a recorded transaction or paste any Base Mainnet transaction hash. The verifier reads the receipt, decodes ERC-8021 builder codes, and displays vault and ERC-8004 registry events when present.

The **Live wallet verifier** (`LiveWalletVerifier`) is on `/proof` and in the Stress tab. Choose SNDKc or NVDAc and run a live `eth_call` with a pasted beneficiary address or a connected wallet. Compare the live multiplier with a naive 1.0x assumption and inspect the attributed calldata, even when the contract reverts. The call uses the recorded agent and current Base state, so its result depends on the session, NAV, and spend at that block. A connected wallet on Base can sign a separate zero-value transaction to itself with a hash of the simulated calldata and the builder code. The wallet pays gas and the proof ledger can verify the transaction after confirmation.

In the Rebalancer tab, **Copy Shareable Mandate Link** saves the mandate and country in the URL. Opening the link restores both and computes a plan. Agents can use `/llms.txt` for endpoint documentation and `curl` examples covering `/api/onchain-proofs`, `/api/verify-tx`, `/api/onchain-simulate`, and `/api/mcp`.

The offline suite covers proof decoding, mocked Base RPC receipts and reverts, ERC-8056 multiplier extremes, mandate parsing, spend caps, and expiry boundaries.

## Verified Base Mainnet Deployment & On-Chain Proofs

| Item | Evidence |
|---|---|
| `StockGuardPolicyVault` (source-verified, Sourcify `exact_match`) | [0xfbA2022A3773258c5048f26E3d56Df8e3E7FA60a](https://basescan.org/address/0xfbA2022A3773258c5048f26E3d56Df8e3E7FA60a#code) · [Blockscout](https://base.blockscout.com/address/0xfbA2022A3773258c5048f26E3d56Df8e3E7FA60a?tab=contract) · [Sourcify API](https://sourcify.dev/server/v2/contract/8453/0xfbA2022A3773258c5048f26E3d56Df8e3E7FA60a) |
| ERC-8004 agent identity | Agent **#1234479** on the canonical registry [`0x8004A169...a432`](https://basescan.org/address/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432) · [8004scan](https://www.8004scan.io/agents/base/1234479) · [register tx](https://basescan.org/tx/0x66024d473b4df3bc9309aa7223f67ec07329bc72443d83874424e418a542d4d2) |
| Policy admin (vault owner) | [`0x5a2E5132001070A7dBce317b53c82f5a8193207F`](https://basescan.org/address/0x5a2E5132001070A7dBce317b53c82f5a8193207F) |
| Scoped agent (`$2,500/day` policy) | [`0x1088eB47B6FB18160c68BE204C1e628c3fD4e8F1`](https://basescan.org/address/0x1088eB47B6FB18160c68BE204C1e628c3fD4e8F1) |
| Guarded rebalance, 0.50 SNDKc at live 8.0x multiplier | [tx](https://basescan.org/tx/0xa4b2e196d206ecec4644531e483f6a2f3884d308980ae75a69daf83ef4cc9e92) |
| Guarded rebalance, 2.00 NVDAc | [tx](https://basescan.org/tx/0x643e51d336c72c7a16c242a4c57cff99e3678651eadab6422e2b6654cee04ad9) |
| On-chain revert proofs (eth_call on the deployed vault) | `UsJurisdictionBlocked`, `MultiplierDriftExceeded`, `DailyCapExceeded`, `AssetNotAllowlisted` |

All configuration and agent calls carry the ERC-8021 builder-code suffix `bc_xqqwd4jb`. Full list of 9 transactions: [`data/base-mainnet-proofs.json`](data/base-mainnet-proofs.json) or `curl https://stockguard-base.vercel.app/api/onchain-proofs` (also reads the live `agentPolicies` state from Base RPC).

Honest scope: all 9 transactions come from the two wallets above (this is a young project, there is no third-party usage yet). The vault is a **non-custodial** policy and daily spend-cap attestation contract: `executeGuardedRebalance` reads live B20 `uiMultiplier()` and Chainlink NAV on Base, enforces the guardrails, and records spend. It does not hold or move tokenized equities.

## Architecture Scope

| Part | Status |
|---|---|
| Coinbase tokenized-stocks API, Base RPC reads, Chainlink feeds, ERC-8004 registry, `ox/erc8021` | Public APIs, contracts and libraries that we call. No partnership is implied. |
| TypeScript client | In-repo only: `import { StockGuardClient } from './src/sdk'`. It is **not published to npm**. |
| Orders | The app builds and checks orders; it does not custody funds or send trades. |

## Verifiable Builder Track Record (@TranDuy-eth)
Shipped public repositories: [stockguard-base](https://github.com/TranDuy-eth/stockguard-base) · [treasuryguard-celo](https://github.com/TranDuy-eth/treasuryguard-celo) · [veripulse-ai](https://github.com/TranDuy-eth/veripulse-ai) · [tailguard-solana](https://github.com/TranDuy-eth/tailguard-solana) · [solpulse-analytics](https://github.com/TranDuy-eth/solpulse-analytics) · [solquant-markets](https://github.com/TranDuy-eth/solquant-markets) · [geckopilot-agent](https://github.com/TranDuy-eth/geckopilot-agent) · [seekertap-solana](https://github.com/TranDuy-eth/seekertap-solana) (native Android app with a CI emulator demo).
