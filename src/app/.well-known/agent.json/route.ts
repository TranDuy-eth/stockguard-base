import { NextResponse } from 'next/server';
import { getBaseDataSuffix } from '@/lib/erc8021';
import { BASE_AGENT_WALLET, BASE_BUILDER_CODE } from '@/constants/builderCode';
import { ERC8004_REGISTRY, getRecordedProofs } from '@/lib/onchainProofs';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const origin = new URL(req.url).origin;
  const card = {
    schema: 'base-agent-card/v1',
    name: 'StockGuard Base',
    version: '1.1.0',
    license: 'MIT',
    description:
      'Multiplier-safe policy and sizing layer for agents trading Coinbase B20 tokenized stocks on Base. Sizes orders by the ERC-8056 uiMultiplier, runs six guardrail gates, and tags calldata with an ERC-8021 builder code.',
    chainId: 8453,
    network: 'Base Mainnet',
    agentWallet: BASE_AGENT_WALLET,
    builderCode: BASE_BUILDER_CODE,
    erc8021DataSuffix: getBaseDataSuffix([BASE_BUILDER_CODE]),
    policyVaultContract: getRecordedProofs().vault,
    policyVaultSource: 'contracts/StockGuardPolicyVault.sol',
    policyAdminWallet: getRecordedProofs().policyAdmin,
    erc8004Registry: ERC8004_REGISTRY,
    erc8004AgentId: getRecordedProofs().erc8004.agentId,
    endpoints: {
      app: origin,
      onchainProofs: `${origin}/api/onchain-proofs`,
      mcp: `${origin}/api/mcp`,
      stocks: `${origin}/api/stocks`,
      rebalance: `${origin}/api/rebalance`,
      guardrailSimulation: `${origin}/api/guardrails/simulate`,
      decodeCalldata: `${origin}/api/decode-calldata`,
    },
    repository: 'https://github.com/TranDuy-eth/stockguard-base',
    capabilities: [
      'list_b20_tokenized_stocks',
      'calculate_erc8056_order_sizing',
      'evaluate_b20_compliance_guardrails',
      'build_attributed_rebalance_plan',
      'decode_erc8021_builder_calldata',
    ],
    guardrailGates: [
      'Non-US jurisdiction attestation',
      'Canonical B20 registry allowlist',
      'Live NAV and transferability',
      'Chainlink NAV staleness bound',
      'ERC-8056 multiplier sizing',
      'Bounded daily spend cap',
    ],
  };

  return NextResponse.json(card, {
    headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=60' },
  });
}
