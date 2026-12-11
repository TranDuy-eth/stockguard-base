import { encodeFunctionData, parseAbi, parseUnits } from 'viem';
import { BASE_AGENT_WALLET, BASE_BUILDER_CODE } from '@/constants/builderCode';
import { appendBuilderAttribution, decodeErc8021Suffix } from './erc8021';
import {
  DEFAULT_POLICY_CONFIG,
  evaluateStockGuardrails,
  type GuardrailPolicyConfig,
  type GuardrailVerdict,
} from './guardrails';
import type { TokenizedStockRecord } from './tokenizedStocks';

const POLICY_VAULT_ABI = parseAbi([
  'function executeGuardedRebalance(address beneficiary, address b20Asset, uint256 rawAmount, uint256 expectedUiMultiplierWad)',
]);

export interface MandateAllocation {
  symbol: string;
  weightPct: number;
  targetNotionalUsd: number;
  rawTokenUnits: number;
  shareEquivalentUnits: number;
  multiplier: number;
  navPriceUsd: number;
  impliedSharePriceUsd: number;
  contractAddress: `0x${string}`;
  navFeedAddress: `0x${string}` | null;
  verdict: GuardrailVerdict;
  attributedCalldata: `0x${string}` | null;
  decodedBuilderCodes: string[];
}

export interface AgentRebalancePlan {
  mandateText: string;
  strategyLabel: string;
  totalBudgetUsd: number;
  agentWallet: string;
  builderCode: string;
  allChecksPassed: boolean;
  allocations: MandateAllocation[];
  reasoningSummary: string[];
}

export const PRESET_MANDATES = [
  {
    id: 'ai-compute',
    label: 'AI Compute & Pre-IPO Basket',
    budgetUsd: 1200,
    prompt: 'Allocate $1,200 across NVDAc 40%, ANTc 30%, SPCXc 20%, SNDKc 10% with ERC-8056 multiplier guardrails',
  },
  {
    id: 'mega-cap-tech',
    label: 'Mega-Cap Tech Defensive',
    budgetUsd: 1500,
    prompt: 'Rebalance $1,500 into GOOGLc 35%, AAPLc 35%, MSFTc 30% using live Chainlink NAV feeds',
  },
  {
    id: 'split-stress',
    label: 'Corporate-Action Multiplier Test (SNDKc 8x)',
    budgetUsd: 900,
    prompt: 'Deploy $900 into SNDKc 60% and NVDAc 40% verifying 8x corporate action share parity',
  },
] as const;

export function parseMandateAllocations(
  prompt: string,
  budgetOverrideUsd: number | undefined,
  availableTokens: TokenizedStockRecord[],
): { budgetUsd: number; targets: Array<{ symbol: string; weightPct: number }> } {
  const budgetMatch = prompt.match(/\$([\d,]+(?:\.\d+)?)/);
  const parsedBudget = budgetMatch ? Number(budgetMatch[1].replace(/,/g, '')) : undefined;
  const budgetUsd =
    budgetOverrideUsd !== undefined && Number.isFinite(budgetOverrideUsd) && budgetOverrideUsd >= 0
      ? budgetOverrideUsd
      : parsedBudget !== undefined && Number.isFinite(parsedBudget)
        ? parsedBudget
        : 1000;

  const byUpper = new Map(availableTokens.map((t) => [t.symbol.toUpperCase(), t.symbol]));
  const targets: Array<{ symbol: string; weightPct: number }> = [];

  // Match patterns like "NVDAc 40%" or "40% NVDAc"
  const forwardRe = /\b([A-Za-z0-9]{2,10}c)\s+(\d{1,3}(?:\.\d+)?)\s*%/gi;
  for (const m of prompt.matchAll(forwardRe)) {
    const canonical = byUpper.get(m[1].toUpperCase()) || m[1];
    const pct = Number(m[2]);
    if (pct > 0) targets.push({ symbol: canonical, weightPct: pct });
  }

  if (targets.length === 0) {
    const reverseRe = /(\d{1,3}(?:\.\d+)?)\s*%\s+([A-Za-z0-9]{2,10}c)\b/gi;
    for (const m of prompt.matchAll(reverseRe)) {
      const canonical = byUpper.get(m[2].toUpperCase()) || m[2];
      const pct = Number(m[1]);
      if (pct > 0) targets.push({ symbol: canonical, weightPct: pct });
    }
  }

  // Match bare tickers if percentages omitted
  if (targets.length === 0) {
    const tickerRe = /\b([A-Za-z]{2,6}c)\b/g;
    const found = [...new Set([...prompt.matchAll(tickerRe)].map((m) => byUpper.get(m[1].toUpperCase()) || m[1]))];
    if (found.length > 0) {
      const even = 100 / found.length;
      for (const sym of found) targets.push({ symbol: sym, weightPct: even });
    }
  }

  if (targets.length === 0) {
    return {
      budgetUsd,
      targets: [
        { symbol: 'NVDAc', weightPct: 40 },
        { symbol: 'ANTc', weightPct: 30 },
        { symbol: 'GOOGLc', weightPct: 20 },
        { symbol: 'SNDKc', weightPct: 10 },
      ],
    };
  }

  const uniqueTargets = new Map<string, (typeof targets)[number]>();
  for (const target of targets) {
    const key = target.symbol.toUpperCase();
    const existing = uniqueTargets.get(key);
    if (existing) existing.weightPct += target.weightPct;
    else uniqueTargets.set(key, target);
  }
  const combinedTargets = [...uniqueTargets.values()];
  const totalPct = combinedTargets.reduce((acc, t) => acc + t.weightPct, 0);
  if (totalPct > 0 && Math.abs(totalPct - 100) > 0.01) {
    return {
      budgetUsd,
      targets: combinedTargets.map((t) => ({ symbol: t.symbol, weightPct: (t.weightPct / totalPct) * 100 })),
    };
  }

  return { budgetUsd, targets: combinedTargets };
}

export function buildAgentRebalancePlan(
  mandateText: string,
  tokens: TokenizedStockRecord[],
  options?: {
    budgetUsd?: number;
    beneficiaryAddress?: `0x${string}`;
    policy?: Partial<GuardrailPolicyConfig>;
    nowMs?: number;
  },
): AgentRebalancePlan {
  const { budgetUsd, targets } = parseMandateAllocations(mandateText, options?.budgetUsd, tokens);
  const policy: GuardrailPolicyConfig = { ...DEFAULT_POLICY_CONFIG, ...options?.policy };
  const registrySet = new Set(tokens.map((t) => t.contractAddress.toLowerCase()));
  const tokenMap = new Map(tokens.map((t) => [t.symbol.toLowerCase(), t]));
  const beneficiary = options?.beneficiaryAddress ?? (BASE_AGENT_WALLET as `0x${string}`);

  let cumulativeSpend = policy.spentTodayUsd;
  const allocations: MandateAllocation[] = [];
  const reasoningSummary: string[] = [];

  for (const target of targets) {
    const asset = tokenMap.get(target.symbol.toLowerCase()) ?? null;
    const notionalUsd = Number(((budgetUsd * target.weightPct) / 100).toFixed(2));
    const stepPolicy: GuardrailPolicyConfig = { ...policy, spentTodayUsd: cumulativeSpend };

    const verdict = evaluateStockGuardrails(
      {
        asset,
        requestedSymbol: target.symbol,
        requestedContractAddress: asset?.contractAddress ?? '0x0000000000000000000000000000000000000000',
        orderNotionalUsd: notionalUsd,
        nowMs: options?.nowMs,
      },
      stepPolicy,
      registrySet,
    );

    let attributedCalldata: `0x${string}` | null = null;
    let decodedBuilderCodes: string[] = [];

    if (verdict.approved && asset && verdict.adjustedTokenUnits !== null && asset.navPriceUsd !== null) {
      cumulativeSpend += notionalUsd;
      const rawAmountBn = parseUnits(verdict.adjustedTokenUnits.toFixed(asset.decimals), asset.decimals);
      const multWad = parseUnits(asset.multiplier.toFixed(18), 18);

      const baseCalldata = encodeFunctionData({
        abi: POLICY_VAULT_ABI,
        functionName: 'executeGuardedRebalance',
        args: [beneficiary, asset.contractAddress, rawAmountBn, multWad],
      });
      attributedCalldata = appendBuilderAttribution(baseCalldata, [BASE_BUILDER_CODE]);
      decodedBuilderCodes = decodeErc8021Suffix(attributedCalldata).codes;

      if (Math.abs(asset.multiplier - 1) > 1e-4) {
        reasoningSummary.push(
          `${asset.symbol}: Corporate-action multiplier ${asset.multiplier.toFixed(4)}x detected -> ${verdict.adjustedTokenUnits.toFixed(4)} B20 tokens = ${verdict.adjustedShareUnits?.toFixed(4)} underlying shares ($${(asset.impliedSharePriceUsd ?? 0).toFixed(2)}/share).`,
        );
      } else {
        reasoningSummary.push(
          `${asset.symbol}: 1.0000x parity -> ${verdict.adjustedTokenUnits.toFixed(4)} B20 tokens at $${asset.navPriceUsd.toFixed(2)} Chainlink NAV.`,
        );
      }
    } else {
      reasoningSummary.push(
        `${target.symbol}: Guardrail blocked (${verdict.violations.join(', ') || 'NO_NAV'}).`,
      );
    }

    allocations.push({
      symbol: asset?.symbol ?? target.symbol,
      weightPct: Number(target.weightPct.toFixed(2)),
      targetNotionalUsd: notionalUsd,
      rawTokenUnits: verdict.adjustedTokenUnits ?? 0,
      shareEquivalentUnits: verdict.adjustedShareUnits ?? 0,
      multiplier: asset?.multiplier ?? 1,
      navPriceUsd: asset?.navPriceUsd ?? 0,
      impliedSharePriceUsd: asset?.impliedSharePriceUsd ?? 0,
      contractAddress: (asset?.contractAddress ?? '0x0000000000000000000000000000000000000000') as `0x${string}`,
      navFeedAddress: asset?.navFeedAddress ?? null,
      verdict,
      attributedCalldata,
      decodedBuilderCodes,
    });
  }

  return {
    mandateText,
    strategyLabel: targets.map((t) => `${t.symbol} ${t.weightPct.toFixed(0)}%`).join(' · '),
    totalBudgetUsd: budgetUsd,
    agentWallet: BASE_AGENT_WALLET,
    builderCode: BASE_BUILDER_CODE,
    allChecksPassed: allocations.every((a) => a.verdict.approved),
    allocations,
    reasoningSummary,
  };
}
