import { NextResponse } from 'next/server';
import { DEFAULT_POLICY_CONFIG, evaluateStockGuardrails } from '@/lib/guardrails';
import { getSnapshotTokens } from '@/lib/tokenizedStocks';

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { scenario?: string };
    const tokens = getSnapshotTokens();
    const registry = new Set(tokens.map((t) => t.contractAddress.toLowerCase()));

    const nvda = tokens.find((t) => t.symbol === 'NVDAc') ?? tokens[0];
    const sndk = tokens.find((t) => t.symbol === 'SNDKc') ?? tokens[0];
    const nowMs = Date.now();

    const scenarios = [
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

    const filtered = body.scenario
      ? scenarios.filter((s) => s.id === body.scenario)
      : scenarios;

    return NextResponse.json({ scenarios: filtered });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Simulation failed' },
      { status: 400 },
    );
  }
}
