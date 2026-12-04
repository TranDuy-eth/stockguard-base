import { BASE_AGENT_WALLET, BASE_BUILDER_CODE } from '../constants/builderCode';
import { appendBuilderAttribution, decodeErc8021Suffix, getBaseDataSuffix } from '../lib/erc8021';
import {
  DEFAULT_POLICY_CONFIG,
  evaluateStockGuardrails,
  type GuardrailPolicyConfig,
  type GuardrailVerdict,
} from '../lib/guardrails';
import { buildAgentRebalancePlan, type AgentRebalancePlan } from '../lib/portfolioAgent';
import type { TokenizedStockRecord } from '../lib/tokenizedStocks';

export interface StockGuardClientConfig {
  agentWallet?: string;
  builderCode?: string;
  /** Base URL of a hosted StockGuard server, used by callMcpTool. */
  baseUrl?: string;
}

export interface OrderSizing {
  symbol: string;
  multiplier: number;
  rawTokenUnits: number;
  shareEquivalentUnits: number;
}

/**
 * Drop-in helpers for agents that trade Coinbase B20 tokenized stocks on Base.
 * Everything except callMcpTool runs locally with no network access.
 */
export class StockGuardClient {
  public readonly agentWallet: string;
  public readonly builderCode: string;
  public readonly baseUrl: string;

  constructor(config: StockGuardClientConfig = {}) {
    this.agentWallet = config.agentWallet ?? BASE_AGENT_WALLET;
    this.builderCode = config.builderCode ?? BASE_BUILDER_CODE;
    this.baseUrl = (config.baseUrl ?? 'https://stockguard-base.vercel.app').replace(/\/$/, '');
  }

  /** ERC-8056 sizing: shares = notionalUsd / navUsd * uiMultiplier. */
  calculateOrderSizing(asset: TokenizedStockRecord, notionalUsd: number): OrderSizing {
    if (asset.navPriceUsd === null || asset.navPriceUsd <= 0) {
      throw new Error(`${asset.symbol} has no live NAV price`);
    }
    if (!Number.isFinite(notionalUsd) || notionalUsd <= 0) {
      throw new Error('notionalUsd must be a positive number');
    }
    const rawTokenUnits = notionalUsd / asset.navPriceUsd;
    return {
      symbol: asset.symbol,
      multiplier: asset.multiplier,
      rawTokenUnits,
      shareEquivalentUnits: rawTokenUnits * asset.multiplier,
    };
  }

  evaluateGuardrails(
    asset: TokenizedStockRecord | null,
    notionalUsd: number,
    registry: TokenizedStockRecord[],
    policy: Partial<GuardrailPolicyConfig> = {},
    nowMs?: number,
  ): GuardrailVerdict {
    return evaluateStockGuardrails(
      {
        asset,
        requestedSymbol: asset?.symbol ?? 'UNKNOWN',
        requestedContractAddress: asset?.contractAddress ?? '0x0000000000000000000000000000000000000000',
        orderNotionalUsd: notionalUsd,
        nowMs,
      },
      { ...DEFAULT_POLICY_CONFIG, ...policy },
      new Set(registry.map((t) => t.contractAddress.toLowerCase())),
    );
  }

  buildRebalancePlan(
    mandate: string,
    tokens: TokenizedStockRecord[],
    options?: { budgetUsd?: number; policy?: Partial<GuardrailPolicyConfig>; nowMs?: number },
  ): AgentRebalancePlan {
    return buildAgentRebalancePlan(mandate, tokens, options);
  }

  /** Idempotently append the ERC-8021 builder-code suffix to calldata. */
  tagCalldata(calldata: `0x${string}`): `0x${string}` {
    return appendBuilderAttribution(calldata, [this.builderCode]);
  }

  decodeBuilderCalldata(calldata: string) {
    return decodeErc8021Suffix(calldata);
  }

  get dataSuffix(): `0x${string}` {
    return getBaseDataSuffix([this.builderCode]);
  }

  /** Call a tool on the hosted MCP server. Requires network access. */
  async callMcpTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
    const res = await fetch(`${this.baseUrl}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    });
    const json = (await res.json()) as {
      result?: { structuredContent?: unknown };
      error?: { message?: string };
    };
    if (json.error) throw new Error(json.error.message || 'MCP call failed');
    return json.result?.structuredContent;
  }
}
