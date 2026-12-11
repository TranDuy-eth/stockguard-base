import StockGuardDashboard from '@/components/StockGuardDashboard';
import { BASE_AGENT_WALLET, BASE_BUILDER_CODE } from '@/constants/builderCode';
import { decodeErc8021Suffix, getBaseDataSuffix } from '@/lib/erc8021';
import { DEFAULT_POLICY_CONFIG, evaluateStockGuardrails } from '@/lib/guardrails';
import { getRecordedProofs } from '@/lib/onchainProofs';
import { buildAgentRebalancePlan, PRESET_MANDATES } from '@/lib/portfolioAgent';
import { getLiveBaseStocksMarket } from '@/lib/tokenizedStocks';
import builderProof from '../../data/base-builder-code.json';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const market = await getLiveBaseStocksMarket(50);
  const initialPlan = buildAgentRebalancePlan(PRESET_MANDATES[0].prompt, market.tokens);

  const registry = new Set(market.tokens.map((t) => t.contractAddress.toLowerCase()));
  const nvda = market.tokens.find((t) => t.symbol === 'NVDAc') ?? market.tokens[0];
  const sndk = market.tokens.find((t) => t.symbol === 'SNDKc') ?? market.tokens[0];
  const nowMs = Date.now();

  const initialScenarios = [
    {
      id: 'us-blocked',
      label: '1. US Jurisdiction Compliance Block',
      description: 'Enforces Base Stocks Maxxing Section 6 non-US restriction when beneficiary country is US.',
      verdict: evaluateStockGuardrails(
        {
          asset: nvda,
          requestedSymbol: nvda.symbol,
          requestedContractAddress: nvda.contractAddress,
          orderNotionalUsd: 500,
          nowMs,
        },
        { ...DEFAULT_POLICY_CONFIG, beneficiaryCountryCode: 'US', nonUsAttested: false },
        registry,
      ),
    },
    {
      id: 'multiplier-trap',
      label: '2. ERC-8056 Corporate-Action Multiplier Trap (SNDKc 8.00x)',
      description:
        'Blocks naive 1:1 token sizing when an equity has a live corporate-action multiplier !== 1 (SNDKc is 8.00x).',
      verdict: evaluateStockGuardrails(
        {
          asset: sndk,
          requestedSymbol: sndk.symbol,
          requestedContractAddress: sndk.contractAddress,
          orderNotionalUsd: 761.33,
          nowMs,
        },
        { ...DEFAULT_POLICY_CONFIG, respectMultiplierAdjustment: false },
        registry,
      ),
    },
    {
      id: 'stale-nav',
      label: '3. Chainlink NAV Staleness Circuit Breaker (Weekend Halt)',
      description: 'Blocks agent execution when Chainlink NAV feed age exceeds tight intraday staleness (1h).',
      verdict: evaluateStockGuardrails(
        {
          asset: { ...nvda, navUpdatedAt: new Date(nowMs - 48 * 3600 * 1000).toISOString() },
          requestedSymbol: nvda.symbol,
          requestedContractAddress: nvda.contractAddress,
          orderNotionalUsd: 500,
          nowMs,
        },
        { ...DEFAULT_POLICY_CONFIG, maxNavStalenessSeconds: 3600 },
        registry,
      ),
    },
    {
      id: 'spoofed-asset',
      label: '4. Unlisted / Spoofed B20 Ticker Rejection',
      description: 'Rejects fake ERC-20 equity contract addresses not issued by Coinbase B20 TokenFactory.',
      verdict: evaluateStockGuardrails(
        {
          asset: null,
          requestedSymbol: 'FAKE_NVDAc',
          requestedContractAddress: '0xdead00000000000000000000000000000000dead',
          orderNotionalUsd: 250,
          nowMs,
        },
        DEFAULT_POLICY_CONFIG,
        registry,
      ),
    },
    {
      id: 'spend-cap',
      label: '5. Bounded Daily Spend Cap Enforcement',
      description: 'Blocks autonomous rebalance orders that exceed remaining daily agent budget ($2,500 cap).',
      verdict: evaluateStockGuardrails(
        {
          asset: nvda,
          requestedSymbol: nvda.symbol,
          requestedContractAddress: nvda.contractAddress,
          orderNotionalUsd: 2200,
          nowMs,
        },
        { ...DEFAULT_POLICY_CONFIG, spentTodayUsd: 400, dailySpendCapUsd: 2500 },
        registry,
      ),
    },
    {
      id: 'compliant-pass',
      label: '6. Compliant Non-US ERC-8056 Adjusted Execution (PASS)',
      description: 'All 6 policy gates pass cleanly for VN beneficiary with live SNDKc 8x share scaling.',
      verdict: evaluateStockGuardrails(
        {
          asset: sndk,
          requestedSymbol: sndk.symbol,
          requestedContractAddress: sndk.contractAddress,
          orderNotionalUsd: 761.33,
          nowMs: sndk.navUpdatedAt ? Date.parse(sndk.navUpdatedAt) + 60_000 : nowMs,
        },
        DEFAULT_POLICY_CONFIG,
        registry,
      ),
    },
  ];

  const dataSuffix = getBaseDataSuffix([BASE_BUILDER_CODE]);
  const sampleCalldata = `0x095ea7b30000000000000000000000000000000000000000000000000000000000000001${dataSuffix.slice(2)}` as `0x${string}`;

  return (
    <StockGuardDashboard
      demoBeneficiary={getRecordedProofs().beneficiary}
      initialMarket={market}
      initialPlan={initialPlan}
      initialScenarios={initialScenarios}
      builderInfo={{
        builderCode: BASE_BUILDER_CODE,
        agentWallet: BASE_AGENT_WALLET,
        registeredAt: builderProof.registeredAt,
        dataSuffix,
        sampleAttributedCalldata: sampleCalldata,
        decodedSample: decodeErc8021Suffix(sampleCalldata),
      }}
    />
  );
}
