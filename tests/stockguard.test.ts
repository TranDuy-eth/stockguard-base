import { describe, expect, it } from 'vitest';
import { BASE_BUILDER_CODE } from '@/constants/builderCode';
import {
  appendBuilderAttribution,
  decodeErc8021Suffix,
  ERC8021_MAGIC_HEX,
  getBaseDataSuffix,
} from '@/lib/erc8021';
import { DEFAULT_POLICY_CONFIG, evaluateStockGuardrails } from '@/lib/guardrails';
import { buildAgentRebalancePlan, parseMandateAllocations } from '@/lib/portfolioAgent';
import { getSnapshotTokens, normalizeB20Token } from '@/lib/tokenizedStocks';
import { handleStockGuardMcpRequest } from '@/lib/mcpServer';
import { StockGuardClient } from '@/sdk/index';
import proofs from '../data/base-mainnet-proofs.json';

describe('ERC-8021 Base Builder Code Attribution', () => {
  it('encodes the registered Base Builder Code using ox/erc8021 schema 0', () => {
    const suffix = getBaseDataSuffix([BASE_BUILDER_CODE]);
    expect(suffix.endsWith(ERC8021_MAGIC_HEX)).toBe(true);
    const decoded = decodeErc8021Suffix(`0x12345678${suffix.slice(2)}`);
    expect(decoded.hasMagicTrailer).toBe(true);
    expect(decoded.schemaId).toBe(0);
    expect(decoded.codes).toEqual([BASE_BUILDER_CODE]);
    expect(decoded.strippedCalldata).toBe('0x12345678');
  });

  it('supports multi-code attribution payloads and strips cleanly', () => {
    const baseData = '0xa9059cbb0000000000000000000000000000000000000000000000000000000000000001' as const;
    const attributed = appendBuilderAttribution(baseData, [BASE_BUILDER_CODE, 'stockguard']);
    const decoded = decodeErc8021Suffix(attributed);
    expect(decoded.codes).toEqual([BASE_BUILDER_CODE, 'stockguard']);
    expect(decoded.strippedCalldata).toBe(baseData);
  });

  it('is idempotent when calldata already carries an ERC-8021 trailer', () => {
    const baseData = '0x095ea7b30000000000000000000000000000000000000000000000000000000000000001' as const;
    const once = appendBuilderAttribution(baseData, [BASE_BUILDER_CODE]);
    const twice = appendBuilderAttribution(once, [BASE_BUILDER_CODE]);
    expect(twice).toBe(once);
  });

  it('returns negative result for calldata without 8021 magic bytes', () => {
    const decoded = decodeErc8021Suffix('0x12345678abcdef');
    expect(decoded.hasMagicTrailer).toBe(false);
    expect(decoded.codes).toEqual([]);
  });

  it('throws on invalid calldata without 4-byte selector', () => {
    expect(() => appendBuilderAttribution('0x12')).toThrow();
  });
});

describe('Tokenized Stock B20 Normalization & ERC-8056 Math', () => {
  it('loads canonical snapshot tokens including NVDAc and 8x SNDKc', () => {
    const tokens = getSnapshotTokens();
    expect(tokens.length).toBeGreaterThan(20);
    const sndk = tokens.find((t) => t.symbol === 'SNDKc');
    expect(sndk).toBeDefined();
    expect(sndk?.multiplier).toBe(8);
    expect(sndk?.shareEquivalentSupply).toBeCloseTo((sndk?.totalSupply ?? 0) * 8, 4);
  });

  it('computes impliedSharePriceUsd by dividing token NAV by ERC-8056 multiplier', () => {
    const rec = normalizeB20Token(
      {
        contract_address: '0xb200000000000000000000397293Cb8cda9a10c5',
        symbol: 'SNDKc',
        name: 'Sandisk Corporation',
        decimals: 8,
        total_supply: 100,
        multiplier: 8,
        nav_price: 800,
      },
      null,
      'live-api',
    );
    expect(rec.shareEquivalentSupply).toBe(800);
    expect(rec.impliedSharePriceUsd).toBe(100);
  });

  it('defaults multiplier to 1 and handles missing NAV safely', () => {
    const rec = normalizeB20Token(
      {
        contract_address: '0xb200000000000000000000000D3176ee4af1102d',
        symbol: 'RKTc',
        name: 'Rocket Companies',
      },
      null,
      'live-api',
    );
    expect(rec.multiplier).toBe(1);
    expect(rec.navPriceUsd).toBeNull();
    expect(rec.impliedSharePriceUsd).toBeNull();
  });
});

describe('StockGuard Policy Guardrails', () => {
  const tokens = getSnapshotTokens();
  const registry = new Set(tokens.map((t) => t.contractAddress.toLowerCase()));
  const nvda = tokens.find((t) => t.symbol === 'NVDAc')!;
  const sndk = tokens.find((t) => t.symbol === 'SNDKc')!;
  const freshNow = nvda.navUpdatedAt ? Date.parse(nvda.navUpdatedAt) + 30_000 : Date.now();

  it('approves valid non-US order within daily cap and fresh NAV', () => {
    const verdict = evaluateStockGuardrails(
      {
        asset: nvda,
        requestedSymbol: nvda.symbol,
        requestedContractAddress: nvda.contractAddress,
        orderNotionalUsd: 500,
        nowMs: freshNow,
      },
      DEFAULT_POLICY_CONFIG,
      registry,
    );
    expect(verdict.approved).toBe(true);
    expect(verdict.violations).toEqual([]);
    expect(verdict.adjustedTokenUnits).toBeGreaterThan(0);
  });

  it('blocks US jurisdiction beneficiary per Base Stocks Maxxing compliance rules', () => {
    const verdict = evaluateStockGuardrails(
      {
        asset: nvda,
        requestedSymbol: nvda.symbol,
        requestedContractAddress: nvda.contractAddress,
        orderNotionalUsd: 500,
        nowMs: freshNow,
      },
      { ...DEFAULT_POLICY_CONFIG, beneficiaryCountryCode: 'US', nonUsAttested: false },
      registry,
    );
    expect(verdict.approved).toBe(false);
    expect(verdict.violations).toContain('US_PERSON_BLOCKED');
  });

  it('blocks unattested non-US callers even when country code is VN', () => {
    const verdict = evaluateStockGuardrails(
      {
        asset: nvda,
        requestedSymbol: nvda.symbol,
        requestedContractAddress: nvda.contractAddress,
        orderNotionalUsd: 500,
        nowMs: freshNow,
      },
      { ...DEFAULT_POLICY_CONFIG, nonUsAttested: false },
      registry,
    );
    expect(verdict.approved).toBe(false);
    expect(verdict.violations).toContain('US_PERSON_BLOCKED');
  });

  it('blocks unlisted / spoofed equity contract addresses', () => {
    const verdict = evaluateStockGuardrails(
      {
        asset: null,
        requestedSymbol: 'FAKE_NVDAc',
        requestedContractAddress: '0x000000000000000000000000000000000000dead',
        orderNotionalUsd: 250,
        nowMs: freshNow,
      },
      DEFAULT_POLICY_CONFIG,
      registry,
    );
    expect(verdict.approved).toBe(false);
    expect(verdict.violations).toEqual(['UNVERIFIED_ASSET_CONTRACT']);
  });

  it('blocks stale Chainlink NAV feeds exceeding max staleness bound', () => {
    const verdict = evaluateStockGuardrails(
      {
        asset: nvda,
        requestedSymbol: nvda.symbol,
        requestedContractAddress: nvda.contractAddress,
        orderNotionalUsd: 500,
        nowMs: freshNow + 10 * 3600 * 1000,
      },
      { ...DEFAULT_POLICY_CONFIG, maxNavStalenessSeconds: 3600 },
      registry,
    );
    expect(verdict.approved).toBe(false);
    expect(verdict.violations).toContain('STALE_NAV_FEED');
  });

  it('blocks naive 1:1 token sizing when ERC-8056 multiplier diverges (SNDKc 8x)', () => {
    const sndkNow = sndk.navUpdatedAt ? Date.parse(sndk.navUpdatedAt) + 30_000 : freshNow;
    const verdict = evaluateStockGuardrails(
      {
        asset: sndk,
        requestedSymbol: sndk.symbol,
        requestedContractAddress: sndk.contractAddress,
        orderNotionalUsd: 700,
        nowMs: sndkNow,
      },
      { ...DEFAULT_POLICY_CONFIG, respectMultiplierAdjustment: false },
      registry,
    );
    expect(verdict.approved).toBe(false);
    expect(verdict.violations).toContain('UNADJUSTED_MULTIPLIER_DRIFT');
  });

  it('blocks orders exceeding bounded daily spend cap', () => {
    const verdict = evaluateStockGuardrails(
      {
        asset: nvda,
        requestedSymbol: nvda.symbol,
        requestedContractAddress: nvda.contractAddress,
        orderNotionalUsd: 2300,
        nowMs: freshNow,
      },
      { ...DEFAULT_POLICY_CONFIG, spentTodayUsd: 400, dailySpendCapUsd: 2500 },
      registry,
    );
    expect(verdict.approved).toBe(false);
    expect(verdict.violations).toContain('DAILY_TURNOVER_CAP_EXCEEDED');
  });

  it('blocks assets with paused features or missing NAV', () => {
    const paused = { ...nvda, pausedFeatures: ['TRANSFER'] };
    const verdict = evaluateStockGuardrails(
      {
        asset: paused,
        requestedSymbol: paused.symbol,
        requestedContractAddress: paused.contractAddress,
        orderNotionalUsd: 100,
        nowMs: freshNow,
      },
      DEFAULT_POLICY_CONFIG,
      registry,
    );
    expect(verdict.approved).toBe(false);
    expect(verdict.violations).toContain('ASSET_PAUSED_OR_NO_NAV');
  });
});

describe('Agentic Portfolio Mandate Solver', () => {
  const tokens = getSnapshotTokens();
  const nvda = tokens.find((t) => t.symbol === 'NVDAc')!;
  const refNow = nvda.navUpdatedAt ? Date.parse(nvda.navUpdatedAt) + 30_000 : Date.now();

  it('parses natural language dollar budget and percentage weights', () => {
    const parsed = parseMandateAllocations('Deploy $1,200 into NVDAc 50% and GOOGLc 50%', undefined, tokens);
    expect(parsed.budgetUsd).toBe(1200);
    expect(parsed.targets).toEqual([
      { symbol: 'NVDAc', weightPct: 50 },
      { symbol: 'GOOGLc', weightPct: 50 },
    ]);
  });

  it('normalizes non-100% weights cleanly', () => {
    const parsed = parseMandateAllocations('Put $500 in 30% NVDAc and 30% AAPLc', undefined, tokens);
    expect(parsed.targets[0].weightPct).toBeCloseTo(50, 4);
    expect(parsed.targets[1].weightPct).toBeCloseTo(50, 4);
  });

  it('builds a full rebalance plan with valid ERC-8021 attributed calldata', () => {
    const plan = buildAgentRebalancePlan(
      'Allocate $1,000 across NVDAc 60% and SNDKc 40%',
      tokens,
      { nowMs: refNow },
    );
    expect(plan.allChecksPassed).toBe(true);
    expect(plan.allocations).toHaveLength(2);
    expect(plan.allocations[0].decodedBuilderCodes).toEqual([BASE_BUILDER_CODE]);
    expect(plan.allocations[1].shareEquivalentUnits).toBeCloseTo(
      plan.allocations[1].rawTokenUnits * 8,
      4,
    );
  });

  it('enforces cumulative daily cap across multi-leg rebalance', () => {
    const plan = buildAgentRebalancePlan(
      'Allocate $2,400 across NVDAc 50% and GOOGLc 50%',
      tokens,
      {
        nowMs: refNow,
        policy: { dailySpendCapUsd: 2000, spentTodayUsd: 400 },
      },
    );
    expect(plan.allocations[0].verdict.approved).toBe(true);
    expect(plan.allocations[1].verdict.approved).toBe(false);
    expect(plan.allocations[1].verdict.violations).toContain('DAILY_TURNOVER_CAP_EXCEEDED');
    expect(plan.allChecksPassed).toBe(false);
  });
});

describe('StockGuard MCP server and SDK', () => {
  const opts = { offlineSnapshotOnly: true } as const;

  it('lists five tools and initializes with the registered builder code', async () => {
    const init = (await handleStockGuardMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize' }, opts)) as unknown as {
      result: { serverInfo: { name: string } };
    };
    expect(init.result.serverInfo.name).toBe('stockguard-base-mcp');

    const list = (await handleStockGuardMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, opts)) as unknown as {
      result: { tools: Array<{ name: string }> };
    };
    expect(list.result.tools).toHaveLength(5);
    expect(list.result.tools.map((t) => t.name)).toContain('calculate_erc8056_order_sizing');
  });

  it('sizes an SNDKc order with the 8x multiplier', async () => {
    const res = (await handleStockGuardMcpRequest(
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'calculate_erc8056_order_sizing', arguments: { symbol: 'SNDKc', notionalUsd: 900 } },
      },
      opts,
    )) as unknown as { result: { structuredContent: { multiplier: number; rawTokenUnits: number; shareEquivalentUnits: number } } };
    const out = res.result.structuredContent;
    expect(out.multiplier).toBe(8);
    expect(out.shareEquivalentUnits).toBeCloseTo(out.rawTokenUnits * 8, 6);
  });

  it('blocks a US beneficiary through the MCP guardrail tool', async () => {
    const res = (await handleStockGuardMcpRequest(
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'evaluate_b20_compliance_guardrails',
          arguments: { symbol: 'NVDAc', notionalUsd: 500, beneficiaryCountryCode: 'US', nonUsAttested: false },
        },
      },
      opts,
    )) as unknown as { result: { structuredContent: { approved: boolean; violations: string[] } } };
    expect(res.result.structuredContent.approved).toBe(false);
    expect(res.result.structuredContent.violations).toContain('US_PERSON_BLOCKED');
  });

  it('builds an attributed plan and decodes the builder code through MCP', async () => {
    const plan = (await handleStockGuardMcpRequest(
      {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: {
          name: 'build_attributed_rebalance_plan',
          arguments: { mandate: 'Allocate $1,000 across NVDAc 60% and SNDKc 40%' },
        },
      },
      opts,
    )) as unknown as {
      result: { structuredContent: { allChecksPassed: boolean; allocations: Array<{ attributedCalldata: string }> } };
    };
    expect(plan.result.structuredContent.allChecksPassed).toBe(true);
    const calldata = plan.result.structuredContent.allocations[0].attributedCalldata;

    const decoded = (await handleStockGuardMcpRequest(
      {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'decode_erc8021_builder_calldata', arguments: { calldata } },
      },
      opts,
    )) as unknown as { result: { structuredContent: { codes: string[] } } };
    expect(decoded.result.structuredContent.codes).toEqual([BASE_BUILDER_CODE]);
  });

  it('returns a JSON-RPC error for unknown tools and the SDK matches the MCP sizing', async () => {
    const bad = (await handleStockGuardMcpRequest(
      { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'nope', arguments: {} } },
      opts,
    )) as unknown as { error: { code: number } };
    expect(bad.error.code).toBe(-32602);

    const sndk = getSnapshotTokens().find((t) => t.symbol === 'SNDKc')!;
    const sizing = new StockGuardClient().calculateOrderSizing(sndk, 900);
    expect(sizing.shareEquivalentUnits).toBeCloseTo(sizing.rawTokenUnits * sndk.multiplier, 6);
  });
});



describe('Base Mainnet on-chain proofs integrity', () => {
  const p = proofs as typeof proofs;
  it('records a deployed vault with distinct admin and agent roles', () => {
    expect(p.chainId).toBe(8453);
    expect(p.vault).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(p.policyAdmin.toLowerCase()).not.toBe(p.agentWallet.toLowerCase());
    expect(p.builderCode).toBe(BASE_BUILDER_CODE);
  });
  it('has well-formed transaction hashes including ERC-8021 tagged calls', () => {
    expect(p.txs.length).toBeGreaterThanOrEqual(8);
    for (const t of p.txs) expect(t.hash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(p.txs.filter((t) => t.erc8021).length).toBeGreaterThanOrEqual(6);
  });
  it('records an ERC-8004 agent id and the four guardrail reverts', () => {
    expect(p.erc8004.agentId).toMatch(/^[0-9]+$/);
    expect(p.reverts.map((r) => r.error).sort()).toEqual(
      ['AssetNotAllowlisted', 'DailyCapExceeded', 'MultiplierDriftExceeded', 'UsJurisdictionBlocked'],
    );
    expect(p.verification.sourcify.match).toBe('exact_match');
  });
});

