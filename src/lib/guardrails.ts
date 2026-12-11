import type { TokenizedStockRecord } from './tokenizedStocks';

export type GuardrailViolationCode =
  | 'US_PERSON_BLOCKED'
  | 'UNVERIFIED_ASSET_CONTRACT'
  | 'STALE_NAV_FEED'
  | 'UNADJUSTED_MULTIPLIER_DRIFT'
  | 'DAILY_TURNOVER_CAP_EXCEEDED'
  | 'SESSION_EXPIRED'
  | 'ASSET_PAUSED_OR_NO_NAV';

export interface GuardrailPolicyConfig {
  beneficiaryCountryCode: string;
  nonUsAttested: boolean;
  dailySpendCapUsd: number;
  spentTodayUsd: number;
  maxNavStalenessSeconds: number;
  respectMultiplierAdjustment: boolean;
  maxAllowedMultiplierDeviationPct: number;
  /** Agent session expiration in Unix seconds, as stored by the vault. */
  expiresAt?: number;
}

export interface GuardrailOrderInput {
  asset: TokenizedStockRecord | null;
  requestedSymbol: string;
  requestedContractAddress: string;
  orderNotionalUsd: number;
  nowMs?: number;
}

export interface GuardrailCheckDetail {
  rule: string;
  passed: boolean;
  code?: GuardrailViolationCode;
  message: string;
}

export interface GuardrailVerdict {
  approved: boolean;
  violations: GuardrailViolationCode[];
  checks: GuardrailCheckDetail[];
  adjustedTokenUnits: number | null;
  adjustedShareUnits: number | null;
}

export const DEFAULT_POLICY_CONFIG: GuardrailPolicyConfig = {
  beneficiaryCountryCode: 'VN',
  nonUsAttested: true,
  dailySpendCapUsd: 2500,
  spentTodayUsd: 400,
  maxNavStalenessSeconds: 72 * 3600, // 72h covers weekend equity market close on Chainlink NAV feeds
  respectMultiplierAdjustment: true,
  maxAllowedMultiplierDeviationPct: 2,
};

export function evaluateStockGuardrails(
  order: GuardrailOrderInput,
  policy: GuardrailPolicyConfig,
  canonicalRegistryAddresses: Set<string>,
): GuardrailVerdict {
  const checks: GuardrailCheckDetail[] = [];
  const violations: GuardrailViolationCode[] = [];
  const nowMs = order.nowMs ?? Date.now();

  if (policy.expiresAt !== undefined && Math.floor(nowMs / 1000) > policy.expiresAt) {
    violations.push('SESSION_EXPIRED');
    checks.push({
      rule: 'Agent Session Expiry',
      passed: false,
      code: 'SESSION_EXPIRED',
      message: 'The agent session has expired.',
    });
  }

  // 1. Non-US Jurisdiction Compliance Gate (Base Stocks Maxxing Section 6)
  const country = policy.beneficiaryCountryCode.trim().toUpperCase();
  if (!policy.nonUsAttested || country === 'US' || country === 'USA') {
    violations.push('US_PERSON_BLOCKED');
    checks.push({
      rule: 'Non-US Jurisdiction Gate',
      passed: false,
      code: 'US_PERSON_BLOCKED',
      message: `Blocked: Coinbase B20 tokenized stocks are restricted for US persons (country=${country || 'UNATTESTED'}).`,
    });
  } else {
    checks.push({
      rule: 'Non-US Jurisdiction Gate',
      passed: true,
      message: `Verified non-US jurisdiction (${country}) with valid compliance attestation.`,
    });
  }

  // 2. Canonical Coinbase B20 Factory Allowlist Gate
  const addrLower = order.requestedContractAddress.toLowerCase();
  if (!order.asset || !canonicalRegistryAddresses.has(addrLower)) {
    violations.push('UNVERIFIED_ASSET_CONTRACT');
    checks.push({
      rule: 'Canonical B20 Registry Allowlist',
      passed: false,
      code: 'UNVERIFIED_ASSET_CONTRACT',
      message: `Blocked: ${order.requestedSymbol} (${order.requestedContractAddress}) is not a canonical Coinbase B20 contract on Base.`,
    });
    return {
      approved: false,
      violations,
      checks,
      adjustedTokenUnits: null,
      adjustedShareUnits: null,
    };
  }
  checks.push({
    rule: 'Canonical B20 Registry Allowlist',
    passed: true,
    message: `Allowlisted B20 asset ${order.asset.symbol} verified at ${order.asset.contractAddress}.`,
  });

  // 3. Paused Features & Missing NAV Check
  if (order.asset.pausedFeatures.length > 0 || order.asset.navPriceUsd === null) {
    violations.push('ASSET_PAUSED_OR_NO_NAV');
    checks.push({
      rule: 'Live NAV & Transferability Gate',
      passed: false,
      code: 'ASSET_PAUSED_OR_NO_NAV',
      message: `Blocked: ${order.asset.symbol} lacks a valid Chainlink NAV price or has paused features (${order.asset.pausedFeatures.join(', ') || 'missing NAV'}).`,
    });
  } else {
    checks.push({
      rule: 'Live NAV & Transferability Gate',
      passed: true,
      message: `Live Chainlink NAV $${order.asset.navPriceUsd.toFixed(4)} / token ($${(order.asset.impliedSharePriceUsd ?? 0).toFixed(2)} / underlying share).`,
    });
  }

  // 4. Chainlink NAV Staleness Gate
  if (order.asset.navUpdatedAt) {
    const updatedMs = Date.parse(order.asset.navUpdatedAt);
    const ageSeconds = Math.max(0, Math.floor((nowMs - updatedMs) / 1000));
    if (Number.isNaN(updatedMs) || ageSeconds > policy.maxNavStalenessSeconds) {
      violations.push('STALE_NAV_FEED');
      checks.push({
        rule: 'Chainlink NAV Staleness Bound',
        passed: false,
        code: 'STALE_NAV_FEED',
        message: `Blocked: NAV feed age (${Math.round(ageSeconds / 3600)}h) exceeds max staleness bound (${Math.round(policy.maxNavStalenessSeconds / 3600)}h).`,
      });
    } else {
      checks.push({
        rule: 'Chainlink NAV Staleness Bound',
        passed: true,
        message: `NAV feed freshness verified (${ageSeconds}s old <= ${policy.maxNavStalenessSeconds}s max).`,
      });
    }
  }

  // 5. ERC-8056 Corporate-Action Multiplier Gate
  const multiplierDriftPct = Math.abs(order.asset.multiplier - 1) * 100;
  if (!policy.respectMultiplierAdjustment && multiplierDriftPct > policy.maxAllowedMultiplierDeviationPct) {
    violations.push('UNADJUSTED_MULTIPLIER_DRIFT');
    checks.push({
      rule: 'ERC-8056 Multiplier Sizing Guard',
      passed: false,
      code: 'UNADJUSTED_MULTIPLIER_DRIFT',
      message: `Blocked: Naive 1:1 sizing ignored ${order.asset.symbol} corporate-action multiplier=${order.asset.multiplier.toFixed(4)}x (${multiplierDriftPct.toFixed(2)}% share-exposure error).`,
    });
  } else {
    checks.push({
      rule: 'ERC-8056 Multiplier Sizing Guard',
      passed: true,
      message: `ERC-8056 uiMultiplier=${order.asset.multiplier.toFixed(6)}x cleanly applied to share-equivalent units.`,
    });
  }

  // 6. Bounded Daily Spend Cap Gate
  if (order.orderNotionalUsd <= 0 || policy.spentTodayUsd + order.orderNotionalUsd > policy.dailySpendCapUsd) {
    violations.push('DAILY_TURNOVER_CAP_EXCEEDED');
    checks.push({
      rule: 'Bounded Daily Spend Cap',
      passed: false,
      code: 'DAILY_TURNOVER_CAP_EXCEEDED',
      message: `Blocked: Order $${order.orderNotionalUsd.toFixed(2)} + spent $${policy.spentTodayUsd.toFixed(2)} exceeds $${policy.dailySpendCapUsd.toFixed(2)} daily cap.`,
    });
  } else {
    checks.push({
      rule: 'Bounded Daily Spend Cap',
      passed: true,
      message: `Within bounded daily authority ($${(policy.spentTodayUsd + order.orderNotionalUsd).toFixed(2)} / $${policy.dailySpendCapUsd.toFixed(2)}).`,
    });
  }

  const nav = order.asset.navPriceUsd;
  const adjustedTokenUnits = nav && nav > 0 ? order.orderNotionalUsd / nav : null;
  const adjustedShareUnits =
    adjustedTokenUnits !== null ? adjustedTokenUnits * order.asset.multiplier : null;

  return {
    approved: violations.length === 0,
    violations,
    checks,
    adjustedTokenUnits,
    adjustedShareUnits,
  };
}
