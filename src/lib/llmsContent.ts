import { ERC8004_REGISTRY, getRecordedProofs } from './onchainProofs';

export function buildLlmsTxt(origin: string): string {
  const site = new URL(origin).origin;
  const proofs = getRecordedProofs();
  const tx = proofs.txs.find(({ label }) => label.startsWith('executeGuardedRebalance')) ?? proofs.txs[0];
  return `# StockGuard Base

> Verify the Base Mainnet policy vault, simulate its guardrails, and size B20 stock orders with ERC-8056 multipliers.

- Base Mainnet chain ID ${proofs.chainId} (0x2105)
- StockGuardPolicyVault ${proofs.vault}, Sourcify ${proofs.verification.sourcify.match}
- ERC-8004 agent #${proofs.erc8004.agentId}, registry ${ERC8004_REGISTRY}
- ERC-8021 builder code ${proofs.builderCode}
- Default simulation caller ${proofs.agentWallet}

The vault reads B20 multipliers and Chainlink NAV and records policy spend when an authorized agent executes a transaction. A simulation uses eth_call and leaves chain state unchanged.

## Endpoints

- [Proof ledger](${site}/proof) — Recorded transactions, live owner and policy, transaction verification, and browser simulation.
- [On-chain proofs](${site}/api/onchain-proofs) — GET the recorded ledger and live vault state.
- [Verify transaction](${site}/api/verify-tx) — GET with a hash query parameter or POST a JSON object with hash. Returns receipt status, block, schema-0 ERC-8021 codes, and decoded logs emitted by the vault or ERC-8004 registry.
- [On-chain simulation](${site}/api/onchain-simulate) — POST JSON with beneficiary, symbol, notionalUsd, and optional useNaiveMultiplier, or send beneficiary, assetAddress, rawAmount, and expectedMultiplierWad. Use decimal strings for uint256 values. Optional caller overrides the default. Contract reverts return HTTP 200 with reverted and errorName.
- [MCP server](${site}/api/mcp) — POST JSON-RPC requests for B20 market data, order sizing, guardrails, mandate planning, and calldata decoding.
- [Agent card](${site}/.well-known/agent.json) — Agent identity, vault, and capabilities.

## curl examples

\`\`\`sh
curl -s '${site}/api/onchain-proofs'
curl -s '${site}/api/verify-tx?hash=${tx.hash}'
curl -s '${site}/api/verify-tx' -H 'Content-Type: application/json' -d '{"hash":"${tx.hash}"}'
curl -s '${site}/api/onchain-simulate' -H 'Content-Type: application/json' -d '{"symbol":"SNDKc","notionalUsd":"100","beneficiary":"${proofs.beneficiary}","useNaiveMultiplier":true}'
curl -s '${site}/api/mcp' -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
\`\`\`
`;
}
