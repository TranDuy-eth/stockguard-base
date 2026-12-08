# StockGuard Base: Judge Guide

Track: **Agentic Stock Finance** (Base Stocks Maxxing). Everything below can be checked from a browser or `curl`, with no wallet and no API key.

| Live app | MCP server | Agent card | Builder code | Repo |
|---|---|---|---|---|
| [stockguard-base.vercel.app](https://stockguard-base.vercel.app) | `POST /api/mcp` | [/.well-known/agent.json](https://stockguard-base.vercel.app/.well-known/agent.json) | `bc_xqqwd4jb` | [GitHub](https://github.com/TranDuy-eth/stockguard-base) |

## The problem it solves

Coinbase B20 tokenized stocks carry an ERC-8056 `uiMultiplier`. After a corporate action, one token is no longer one share. `SNDKc` currently has a multiplier of `8.0`, so an agent that sizes 1:1 is off by 800%. StockGuard sizes every order as `shares = notionalUsd / navUsd * uiMultiplier`, then runs six gates before it produces calldata.

## Check it in about 2 minutes

0. **On-chain proof.** `curl -s https://stockguard-base.vercel.app/api/onchain-proofs` returns the deployed vault, the ERC-8004 id, all tx hashes and the live `agentPolicies` read from Base RPC. Verified source: [BaseScan](https://basescan.org/address/0xfbA2022A3773258c5048f26E3d56Df8e3E7FA60a#code) · [Blockscout](https://base.blockscout.com/address/0xfbA2022A3773258c5048f26E3d56Df8e3E7FA60a?tab=contract).

1. **Live market.** Open the [app](https://stockguard-base.vercel.app) and read the KPI strip. The data comes from the Coinbase tokenized-stocks API plus Base mainnet RPC reads of `uiMultiplier()` and Chainlink `latestRoundData()`. The `source` field says `live-api+rpc` when both worked and `snapshot-fallback` when they did not.
2. **Multiplier trap.** In the app, open the stress tab and run the `SNDKc 8x` scenario. A naive 1:1 order is blocked with `UNADJUSTED_MULTIPLIER_DRIFT`; the adjusted order passes.
3. **Six gates.** The scenarios cover: non-US attestation, canonical B20 allowlist, live NAV and paused features, NAV staleness, multiplier sizing, and a daily spend cap.
4. **ERC-8021 attribution.** In the app, open the ERC-8021 tab. Calldata for each approved order ends with the suffix for builder code `bc_xqqwd4jb`. The decoder tab reads it back.

```bash
# Size an order with the 8x multiplier
curl -s https://stockguard-base.vercel.app/api/mcp -H "content-type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"calculate_erc8056_order_sizing","arguments":{"symbol":"SNDKc","notionalUsd":900}}}'

# Run the guardrails for a US beneficiary (blocked)
curl -s https://stockguard-base.vercel.app/api/mcp -H "content-type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"evaluate_b20_compliance_guardrails","arguments":{"symbol":"NVDAc","notionalUsd":500,"beneficiaryCountryCode":"US","nonUsAttested":false}}}'

# Turn a mandate into attributed orders
curl -s https://stockguard-base.vercel.app/api/mcp -H "content-type: application/json" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"build_attributed_rebalance_plan","arguments":{"mandate":"Allocate $1,000 across NVDAc 60% and SNDKc 40%"}}}'
```

The MCP server exposes five tools: `list_b20_tokenized_stocks`, `calculate_erc8056_order_sizing`, `evaluate_b20_compliance_guardrails`, `build_attributed_rebalance_plan` and `decode_erc8021_builder_calldata`. A TypeScript client is in [`src/sdk/index.ts`](src/sdk/index.ts).

## Run the tests

```bash
npm ci
npm run typecheck
npm test        # offline, uses the bundled B20 snapshot
npm run build
```

GitHub Actions runs these plus `npm audit --omit=dev` on every push.

## What is live and what is only built

| Part | Status |
|---|---|
| Live B20 list, NAV and `uiMultiplier` reads from Coinbase API and Base RPC | **Live** |
| Builder code `bc_xqqwd4jb` registered through the Base builder-code API | **Live** (registered, see `data/base-builder-code.json`) |
| ERC-8021 suffix on generated calldata | **Built and tested** (encoded and decoded in unit tests) |
| Six guardrail gates and the mandate solver | **Built and tested** |
| MCP server and agent card | **Live** |
| `StockGuardPolicyVault.sol` | **Live on Base mainnet**, Sourcify `exact_match`: [0xfbA2022A3773258c5048f26E3d56Df8e3E7FA60a](https://basescan.org/address/0xfbA2022A3773258c5048f26E3d56Df8e3E7FA60a#code). Admin and agent are separate wallets; 2 guarded rebalances and 4 revert proofs are recorded in [`data/base-mainnet-proofs.json`](data/base-mainnet-proofs.json) |
| ERC-8004 identity | **Live**: agent #1234479 on the canonical Base registry ([8004scan](https://www.8004scan.io/agents/base/1234479)) |
| Trading with real funds | **Not done.** The vault attests policy and spend; it does not custody or move B20 tokens |
| Independent usage | **None yet.** All 9 mainnet transactions are from our own two wallets |

## Where to look in the code

- [`src/lib/guardrails.ts`](src/lib/guardrails.ts): the six gates
- [`src/lib/portfolioAgent.ts`](src/lib/portfolioAgent.ts): mandate parser and rebalance planner
- [`src/lib/tokenizedStocks.ts`](src/lib/tokenizedStocks.ts): Coinbase API and Base RPC reads
- [`src/lib/erc8021.ts`](src/lib/erc8021.ts): builder-code suffix encode and decode
- [`src/lib/mcpServer.ts`](src/lib/mcpServer.ts): JSON-RPC MCP handler
- [`contracts/StockGuardPolicyVault.sol`](contracts/StockGuardPolicyVault.sol): on-chain policy vault source

## Scope and builder record

- The TypeScript client is in-repo only (`./src/sdk`) and is not published to npm.
- Coinbase API, Base RPC, Chainlink, the ERC-8004 registry and `ox/erc8021` are public APIs, contracts and libraries we call; no partnership is implied.
- Builder track record (@TranDuy-eth): [stockguard-base](https://github.com/TranDuy-eth/stockguard-base), [treasuryguard-celo](https://github.com/TranDuy-eth/treasuryguard-celo), [veripulse-ai](https://github.com/TranDuy-eth/veripulse-ai), [tailguard-solana](https://github.com/TranDuy-eth/tailguard-solana), [solpulse-analytics](https://github.com/TranDuy-eth/solpulse-analytics), [solquant-markets](https://github.com/TranDuy-eth/solquant-markets), [geckopilot-agent](https://github.com/TranDuy-eth/geckopilot-agent), [seekertap-solana](https://github.com/TranDuy-eth/seekertap-solana).
