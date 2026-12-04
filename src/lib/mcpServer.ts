import { BASE_AGENT_WALLET, BASE_BUILDER_CODE } from '@/constants/builderCode';
import { decodeErc8021Suffix, getBaseDataSuffix } from './erc8021';
import {
  DEFAULT_POLICY_CONFIG,
  evaluateStockGuardrails,
  type GuardrailPolicyConfig,
} from './guardrails';
import { buildAgentRebalancePlan } from './portfolioAgent';
import {
  getLiveBaseStocksMarket,
  getSnapshotTokens,
  type TokenizedStockRecord,
} from './tokenizedStocks';

export const STOCKGUARD_MCP_INFO = {
  name: 'stockguard-base-mcp',
  version: '1.1.0',
  protocolVersion: '2025-03-26',
  chainId: 8453,
  agentWallet: BASE_AGENT_WALLET,
  builderCode: BASE_BUILDER_CODE,
} as const;

export const STOCKGUARD_MCP_TOOLS = [
  {
    name: 'list_b20_tokenized_stocks',
    description:
      'List Coinbase B20 tokenized stocks on Base with live NAV, ERC-8056 uiMultiplier and the implied price per underlying share.',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string', description: 'Optional ticker filter such as NVDAc or SNDKc' },
        limit: { type: 'number', description: 'Max tokens to return (default 30, max 200)' },
      },
    },
  },
  {
    name: 'calculate_erc8056_order_sizing',
    description:
      'Convert a USD notional into B20 token units and underlying share units using the ERC-8056 uiMultiplier, and report the error a naive 1:1 sizing would make.',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string' },
        notionalUsd: { type: 'number' },
      },
      required: ['symbol', 'notionalUsd'],
    },
  },
  {
    name: 'evaluate_b20_compliance_guardrails',
    description:
      'Run the six StockGuard gates (non-US attestation, canonical B20 allowlist, live NAV, NAV staleness, multiplier sizing, daily spend cap) for one order.',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string' },
        notionalUsd: { type: 'number' },
        beneficiaryCountryCode: { type: 'string', description: 'ISO country code, default VN' },
        nonUsAttested: { type: 'boolean' },
        spentTodayUsd: { type: 'number' },
        dailySpendCapUsd: { type: 'number' },
        respectMultiplierAdjustment: { type: 'boolean' },
        maxNavStalenessSeconds: { type: 'number' },
      },
      required: ['symbol', 'notionalUsd'],
    },
  },
  {
    name: 'build_attributed_rebalance_plan',
    description:
      'Turn a natural-language mandate such as "Allocate $1,000 across NVDAc 60% and SNDKc 40%" into multiplier-safe orders, each guardrail-checked and with ERC-8021 builder-code calldata.',
    inputSchema: {
      type: 'object',
      properties: {
        mandate: { type: 'string' },
        budgetUsd: { type: 'number' },
        beneficiaryCountryCode: { type: 'string' },
        nonUsAttested: { type: 'boolean' },
        spentTodayUsd: { type: 'number' },
        dailySpendCapUsd: { type: 'number' },
      },
      required: ['mandate'],
    },
  },
  {
    name: 'decode_erc8021_builder_calldata',
    description: 'Decode trailing ERC-8021 builder-code attribution bytes from EVM calldata.',
    inputSchema: {
      type: 'object',
      properties: { calldata: { type: 'string', description: '0x-prefixed hex calldata' } },
      required: ['calldata'],
    },
  },
] as const;

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface McpHandlerOptions {
  /** Use the bundled B20 snapshot instead of live Coinbase and Base RPC reads (used by tests). */
  offlineSnapshotOnly?: boolean;
  /** Override the clock used by NAV staleness checks. */
  nowMs?: number;
}

async function loadTokens(options: McpHandlerOptions) {
  if (options.offlineSnapshotOnly) {
    return { tokens: getSnapshotTokens(), source: 'snapshot-fallback' as const, referenceMs: undefined };
  }
  const market = await getLiveBaseStocksMarket(200);
  return { tokens: market.tokens, source: market.source, referenceMs: undefined };
}

function findToken(tokens: TokenizedStockRecord[], symbol: unknown): TokenizedStockRecord | null {
  const wanted = String(symbol ?? '').trim().toLowerCase();
  return tokens.find((t) => t.symbol.toLowerCase() === wanted) ?? null;
}

function referenceNow(asset: TokenizedStockRecord | null, options: McpHandlerOptions): number {
  if (options.nowMs !== undefined) return options.nowMs;
  if (options.offlineSnapshotOnly && asset?.navUpdatedAt) {
    return Date.parse(asset.navUpdatedAt) + 30_000;
  }
  return Date.now();
}

function policyFromArgs(args: Record<string, unknown>): Partial<GuardrailPolicyConfig> {
  const policy: Partial<GuardrailPolicyConfig> = {};
  if (typeof args.beneficiaryCountryCode === 'string') policy.beneficiaryCountryCode = args.beneficiaryCountryCode;
  if (typeof args.nonUsAttested === 'boolean') policy.nonUsAttested = args.nonUsAttested;
  if (typeof args.spentTodayUsd === 'number') policy.spentTodayUsd = args.spentTodayUsd;
  if (typeof args.dailySpendCapUsd === 'number') policy.dailySpendCapUsd = args.dailySpendCapUsd;
  if (typeof args.respectMultiplierAdjustment === 'boolean') {
    policy.respectMultiplierAdjustment = args.respectMultiplierAdjustment;
  }
  if (typeof args.maxNavStalenessSeconds === 'number') {
    policy.maxNavStalenessSeconds = args.maxNavStalenessSeconds;
  }
  return policy;
}

function toolError(id: string | number | null, code: number, message: string) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

/**
 * Handles one JSON-RPC 2.0 MCP request. Kept free of framework code so the Next.js
 * route and the unit tests run exactly the same path.
 */
export async function handleStockGuardMcpRequest(req: JsonRpcRequest, options: McpHandlerOptions = {}) {
  const id = req.id ?? null;
  const method = req.method;

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: STOCKGUARD_MCP_INFO.protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: STOCKGUARD_MCP_INFO.name, version: STOCKGUARD_MCP_INFO.version },
      },
    };
  }

  if (method === 'notifications/initialized' || method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: STOCKGUARD_MCP_TOOLS } };
  }

  if (method !== 'tools/call') {
    return toolError(id, -32601, `Method not found: ${String(method)}`);
  }

  const params = req.params || {};
  const toolName = String(params.name || '');
  const args = (params.arguments || {}) as Record<string, unknown>;

  let output: unknown;
  try {
    switch (toolName) {
      case 'list_b20_tokenized_stocks': {
        const { tokens, source } = await loadTokens(options);
        const limitRaw = Number(args.limit ?? 30);
        const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 200) : 30;
        const filtered =
          typeof args.symbol === 'string' && args.symbol.trim()
            ? tokens.filter((t) => t.symbol.toLowerCase() === String(args.symbol).trim().toLowerCase())
            : tokens;
        output = {
          source,
          count: filtered.length,
          tokens: filtered.slice(0, limit).map((t) => ({
            symbol: t.symbol,
            name: t.name,
            contractAddress: t.contractAddress,
            multiplier: t.multiplier,
            navPriceUsd: t.navPriceUsd,
            impliedSharePriceUsd: t.impliedSharePriceUsd,
            navUpdatedAt: t.navUpdatedAt,
            pausedFeatures: t.pausedFeatures,
          })),
        };
        break;
      }
      case 'calculate_erc8056_order_sizing': {
        const { tokens, source } = await loadTokens(options);
        const asset = findToken(tokens, args.symbol);
        const notionalUsd = Number(args.notionalUsd);
        if (!asset) return toolError(id, -32602, `Unknown B20 symbol: ${String(args.symbol)}`);
        if (!Number.isFinite(notionalUsd) || notionalUsd <= 0) {
          return toolError(id, -32602, 'notionalUsd must be a positive number');
        }
        if (asset.navPriceUsd === null) {
          return toolError(id, -32602, `${asset.symbol} has no live NAV price`);
        }
        const tokenUnits = notionalUsd / asset.navPriceUsd;
        const shareUnits = tokenUnits * asset.multiplier;
        const naiveShareValueUsd = tokenUnits * (asset.impliedSharePriceUsd ?? asset.navPriceUsd);
        output = {
          source,
          symbol: asset.symbol,
          multiplier: asset.multiplier,
          navPriceUsd: asset.navPriceUsd,
          impliedSharePriceUsd: asset.impliedSharePriceUsd,
          notionalUsd,
          rawTokenUnits: tokenUnits,
          shareEquivalentUnits: shareUnits,
          formula: 'shares = notionalUsd / navUsd * uiMultiplier',
          naiveSizingNote:
            asset.multiplier !== 1
              ? `Treating 1 token as 1 share would mis-state exposure by ${(Math.abs(asset.multiplier - 1) * 100).toFixed(2)}% (naive share value ${naiveShareValueUsd.toFixed(2)} USD vs ${notionalUsd.toFixed(2)} USD intended).`
              : 'Multiplier is 1.0, naive and adjusted sizing agree.',
        };
        break;
      }
      case 'evaluate_b20_compliance_guardrails': {
        const { tokens, source } = await loadTokens(options);
        const asset = findToken(tokens, args.symbol);
        const notionalUsd = Number(args.notionalUsd);
        if (!Number.isFinite(notionalUsd)) {
          return toolError(id, -32602, 'notionalUsd must be a number');
        }
        const registry = new Set(tokens.map((t) => t.contractAddress.toLowerCase()));
        const verdict = evaluateStockGuardrails(
          {
            asset,
            requestedSymbol: String(args.symbol ?? ''),
            requestedContractAddress: asset?.contractAddress ?? '0x0000000000000000000000000000000000000000',
            orderNotionalUsd: notionalUsd,
            nowMs: referenceNow(asset, options),
          },
          { ...DEFAULT_POLICY_CONFIG, ...policyFromArgs(args) },
          registry,
        );
        output = { source, symbol: asset?.symbol ?? String(args.symbol ?? ''), ...verdict };
        break;
      }
      case 'build_attributed_rebalance_plan': {
        const { tokens, source } = await loadTokens(options);
        const firstAsset = tokens[0] ?? null;
        const plan = buildAgentRebalancePlan(String(args.mandate || ''), tokens, {
          budgetUsd: typeof args.budgetUsd === 'number' ? args.budgetUsd : undefined,
          policy: policyFromArgs(args),
          nowMs: referenceNow(firstAsset, options),
        });
        output = { source, ...plan };
        break;
      }
      case 'decode_erc8021_builder_calldata': {
        const calldata = String(args.calldata || '');
        output = {
          ...decodeErc8021Suffix(calldata),
          registeredBuilderCode: BASE_BUILDER_CODE,
          registeredDataSuffix: getBaseDataSuffix([BASE_BUILDER_CODE]),
        };
        break;
      }
      default:
        return toolError(id, -32602, `Unknown MCP tool: ${toolName}`);
    }
  } catch (err) {
    return toolError(id, -32603, err instanceof Error ? err.message : 'Tool execution failed');
  }

  return {
    jsonrpc: '2.0',
    id,
    result: {
      content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
      structuredContent: output,
    },
  };
}
