'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Code2,
  Cpu,
  ExternalLink,
  Layers,
  Link2,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import OnchainProofsPanel from '@/components/OnchainProofsPanel';
import LiveWalletVerifier from '@/components/LiveWalletVerifier';
import type { MarketSnapshotResponse } from '@/lib/tokenizedStocks';
import type { AgentRebalancePlan } from '@/lib/portfolioAgent';
import type { GuardrailVerdict } from '@/lib/guardrails';
import type { Erc8021DecodeResult } from '@/lib/erc8021';

interface ScenarioItem {
  id: string;
  label: string;
  description: string;
  verdict: GuardrailVerdict;
}

interface BuilderCodeInfo {
  builderCode: string;
  agentWallet: string;
  registeredAt: string;
  dataSuffix: `0x${string}`;
  sampleAttributedCalldata: `0x${string}`;
  decodedSample: Erc8021DecodeResult;
}

interface Props {
  initialMarket: MarketSnapshotResponse;
  initialPlan: AgentRebalancePlan;
  initialScenarios: ScenarioItem[];
  builderInfo: BuilderCodeInfo;
  demoBeneficiary: string;
}

type TabKey = 'market' | 'rebalancer' | 'stress' | 'erc8021';

const PRESETS = [
  {
    id: 'ai-compute',
    label: 'AI Compute & Pre-IPO Basket',
    prompt:
      'Allocate $1,200 across NVDAc 40%, ANTc 30%, SPCXc 20%, SNDKc 10% with ERC-8056 multiplier guardrails',
  },
  {
    id: 'mega-cap-tech',
    label: 'Mega-Cap Tech Defensive',
    prompt: 'Rebalance $1,500 into GOOGLc 35%, AAPLc 35%, MSFTc 30% using live Chainlink NAV feeds',
  },
  {
    id: 'split-stress',
    label: 'Corporate-Action 8x Check (SNDKc)',
    prompt: 'Deploy $900 into SNDKc 60% and NVDAc 40% verifying 8x corporate action share parity',
  },
];

export default function StockGuardDashboard({
  initialMarket,
  initialPlan,
  initialScenarios,
  builderInfo,
  demoBeneficiary,
}: Props) {
  const [activeTab, setActiveTab] = useState<TabKey>('market');
  const [market, setMarket] = useState<MarketSnapshotResponse>(initialMarket);
  const [refreshing, setRefreshing] = useState(false);

  const [mandateText, setMandateText] = useState(initialPlan.mandateText);
  const [countryCode, setCountryCode] = useState('VN');
  const [respectMultiplier, setRespectMultiplier] = useState(true);
  const [plan, setPlan] = useState<AgentRebalancePlan>(initialPlan);
  const [rebalanceLoading, setRebalanceLoading] = useState(false);
  const [rebalanceError, setRebalanceError] = useState('');
  const [shareFeedback, setShareFeedback] = useState('');

  const [scenarios, setScenarios] = useState<ScenarioItem[]>(initialScenarios);
  const [stressLoading, setStressLoading] = useState(false);

  const [calldataInput, setCalldataInput] = useState<string>(
    initialPlan.allocations.find((a) => a.attributedCalldata)?.attributedCalldata ||
      builderInfo.sampleAttributedCalldata,
  );
  const [decodedResult, setDecodedResult] = useState<Erc8021DecodeResult>(builderInfo.decodedSample);
  const [decodeLoading, setDecodeLoading] = useState(false);

  const topMarkets = useMemo(() => market.tokens.slice(0, 14), [market.tokens]);

  async function refreshMarket() {
    setRefreshing(true);
    try {
      const res = await fetch('/api/stocks?limit=30');
      if (res.ok) {
        const json = (await res.json()) as MarketSnapshotResponse;
        setMarket(json);
      }
    } finally {
      setRefreshing(false);
    }
  }

  const runRebalance = useCallback(async (prompt: string, country: string, multiplierSafe: boolean) => {
    setMandateText(prompt);
    setRebalanceError('');
    setRebalanceLoading(true);
    try {
      const res = await fetch('/api/rebalance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mandateText: prompt,
          policy: {
            beneficiaryCountryCode: country,
            nonUsAttested: country !== 'US',
            respectMultiplierAdjustment: multiplierSafe,
          },
        }),
      });
      if (!res.ok) throw new Error('Could not compute the rebalance plan. Try again.');
      const json = (await res.json()) as { plan: AgentRebalancePlan };
      setPlan(json.plan);
      const firstCalldata = json.plan.allocations.find((a) => a.attributedCalldata)?.attributedCalldata;
      if (firstCalldata) setCalldataInput(firstCalldata);
    } catch {
      setRebalanceError('Could not compute the rebalance plan. Try again.');
    } finally {
      setRebalanceLoading(false);
    }
  }, []);

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const mandate = query.get('mandate');
    const country = query.get('country')?.toUpperCase();
    const validCountry = country && ['VN', 'SG', 'GB', 'US'].includes(country) ? country : null;
    if (!mandate && !validCountry) return;
    setActiveTab('rebalancer');
    setCountryCode(validCountry ?? 'VN');
    void runRebalance(mandate || initialPlan.mandateText, validCountry ?? 'VN', true);
  }, [initialPlan.mandateText, runRebalance]);

  async function copyMandateLink() {
    const url = new URL('/', window.location.origin);
    url.search = new URLSearchParams({ mandate: mandateText, country: countryCode }).toString();
    try {
      await navigator.clipboard.writeText(url.toString());
      setShareFeedback('Mandate link copied.');
    } catch {
      setShareFeedback('Clipboard unavailable. Copy the link from the address bar.');
      window.history.replaceState(window.history.state, '', url);
    }
  }

  async function runStressSuite() {
    setStressLoading(true);
    try {
      const res = await fetch('/api/guardrails/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (res.ok) {
        const json = (await res.json()) as { scenarios: ScenarioItem[] };
        setScenarios(json.scenarios);
      }
    } finally {
      setStressLoading(false);
    }
  }

  async function decodeCalldata() {
    setDecodeLoading(true);
    try {
      const res = await fetch('/api/decode-calldata', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ calldata: calldataInput }),
      });
      if (res.ok) {
        const json = (await res.json()) as Erc8021DecodeResult;
        setDecodedResult(json);
      }
    } finally {
      setDecodeLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#070B12] text-slate-100">
      {/* Top Bar */}
      <header className="border-b border-slate-800/80 bg-[#0B111E]/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-blue-500/40 bg-blue-500/15 text-blue-400">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-white">StockGuard Base</h1>
                <span className="rounded-full border border-blue-500/30 bg-blue-500/10 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-blue-300">
                  Agentic Stock Finance
                </span>
              </div>
              <p className="text-xs text-slate-400">
                ERC-8056 Multiplier-Safe B20 Portfolio Agent &amp; Policy Vault on Base Mainnet
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1.5">
              <span className="text-slate-400">Base Block: </span>
              <span className="font-mono font-semibold text-emerald-400">
                #{Number(market.baseBlockNumber).toLocaleString()}
              </span>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1.5">
              <span className="text-slate-400">Builder Code: </span>
              <span className="font-mono font-semibold text-blue-400">{builderInfo.builderCode}</span>
            </div>
            <Link href="/proof" className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/50 bg-blue-500/10 px-3 py-1.5 font-medium text-blue-200 hover:bg-blue-500/20">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> Live Proofs
            </Link>
            <a href="/llms.txt" className="rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1.5 font-medium text-slate-200 hover:border-blue-500/50 hover:text-white">llms.txt</a>
            <a
              href="/api/mcp"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1.5 font-medium text-slate-200 transition hover:border-blue-500/50 hover:text-white"
            >
              <Code2 className="h-3.5 w-3.5" />
              MCP Server
            </a>
            <a
              href="/.well-known/agent.json"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1.5 font-medium text-slate-200 transition hover:border-blue-500/50 hover:text-white"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              agent.json
            </a>
            <button
              type="button"
              onClick={refreshMarket}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/90 px-3 py-1.5 font-medium text-slate-200 transition hover:border-blue-500/50 hover:text-white disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Sync Live B20
            </button>
          </div>
        </div>
      </header>

      {/* KPI Strip */}
      <section className="mx-auto grid max-w-7xl grid-cols-1 gap-4 px-6 pt-6 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-800/80 bg-[#0D1424] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Live Coinbase B20 Assets</span>
            <Layers className="h-4 w-4 text-blue-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">{market.totalLiveAssets} Equities</div>
          <div className="mt-1 text-xs text-emerald-400">Source: {market.source}</div>
        </div>

        <div className="rounded-xl border border-slate-800/80 bg-[#0D1424] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Corporate Action Multipliers</span>
            <AlertTriangle className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-300">
            {market.corporateActionAlertsCount} Active Shifts
          </div>
          <div className="mt-1 text-xs text-slate-400">
            e.g. SNDKc 8.00x · NVDAc 1.0005x · AAPLc 1.0005x
          </div>
        </div>

        <div className="rounded-xl border border-slate-800/80 bg-[#0D1424] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Compliance &amp; Policy Gates</span>
            <Lock className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">6 Deterministic Guards</div>
          <div className="mt-1 text-xs text-slate-400">
            Non-US Gate · Chainlink Staleness · ERC-8056 Cap
          </div>
        </div>

        <div className="rounded-xl border border-slate-800/80 bg-[#0D1424] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Agent Attribution (ERC-8021)</span>
            <Code2 className="h-4 w-4 text-indigo-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-blue-400">
            {builderInfo.builderCode}
          </div>
          <div className="mt-1 truncate font-mono text-[11px] text-slate-400">
            Agent: {builderInfo.agentWallet}
          </div>
        </div>
      </section>

      <OnchainProofsPanel />

      {/* Navigation Tabs */}
      <nav className="mx-auto mt-6 max-w-7xl px-6">
        <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
          <button
            type="button"
            onClick={() => setActiveTab('market')}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
              activeTab === 'market'
                ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/20'
                : 'bg-slate-900/70 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <TrendingUp className="h-4 w-4" />
            Live B20 Market &amp; Multipliers
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('rebalancer')}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
              activeTab === 'rebalancer'
                ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/20'
                : 'bg-slate-900/70 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Cpu className="h-4 w-4" />
            Agentic Rebalancer
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('stress')}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
              activeTab === 'stress'
                ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/20'
                : 'bg-slate-900/70 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <ShieldAlert className="h-4 w-4" />
            Guardrail Stress Lab
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('erc8021')}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
              activeTab === 'erc8021'
                ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/20'
                : 'bg-slate-900/70 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Activity className="h-4 w-4" />
            Builder Code &amp; ERC-8021
          </button>
        </div>
      </nav>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-6 py-6">
        {activeTab === 'market' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-white">
                  Coinbase B20 Tokenized Equities &amp; Chainlink NAV Feeds on Base
                </h2>
                <p className="text-xs text-slate-400">
                  TokenFactory: <span className="font-mono">{market.tokenFactoryAddress}</span> · PolicyRegistry:{' '}
                  <span className="font-mono">{market.policyRegistryAddress}</span>
                </p>
              </div>
              <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-300">
                1 B20 Token = uiMultiplier() Underlying Shares (ERC-8056)
              </span>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-800 bg-[#0D1424]">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-800 bg-slate-900/60 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Ticker</th>
                    <th className="px-4 py-3">Underlying Equity</th>
                    <th className="px-4 py-3 text-right">Token NAV (Chainlink)</th>
                    <th className="px-4 py-3 text-right">ERC-8056 Multiplier</th>
                    <th className="px-4 py-3 text-right">Implied / Share</th>
                    <th className="px-4 py-3 text-right">Circulating Supply</th>
                    <th className="px-4 py-3">Base Contract</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {topMarkets.map((t) => {
                    const hasMultiplierShift = Math.abs(t.multiplier - 1) > 1e-6;
                    return (
                      <tr key={t.contractAddress} className="hover:bg-slate-800/30">
                        <td className="px-4 py-3 font-mono font-semibold text-white">{t.symbol}</td>
                        <td className="px-4 py-3 text-slate-300">{t.name}</td>
                        <td className="px-4 py-3 text-right font-mono text-emerald-300">
                          {t.navPriceUsd !== null ? `$${t.navPriceUsd.toFixed(2)}` : 'No Feed'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono">
                          <span
                            className={`rounded px-2 py-0.5 text-xs font-semibold ${
                              hasMultiplierShift
                                ? 'border border-amber-500/40 bg-amber-500/15 text-amber-300'
                                : 'bg-slate-800 text-slate-300'
                            }`}
                          >
                            {t.multiplier.toFixed(4)}x
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-slate-200">
                          {t.impliedSharePriceUsd !== null ? `$${t.impliedSharePriceUsd.toFixed(2)}` : '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-slate-300">
                          {t.totalSupply.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-blue-400">
                          <a
                            href={`https://basescan.org/address/${t.contractAddress}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 hover:underline"
                          >
                            {t.contractAddress.slice(0, 10)}...{t.contractAddress.slice(-6)}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'rebalancer' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-4 rounded-xl border border-slate-800 bg-[#0D1424] p-5 lg:col-span-5">
              <h2 className="text-base font-semibold text-white">Agentic Portfolio Mandate</h2>
              <p className="text-xs text-slate-400">
                Enter a natural-language B20 allocation instruction. StockGuard converts token units via ERC-8056{' '}
                <code className="text-blue-300">uiMultiplier()</code>, checks all 6 guardrails, and appends Base Builder
                Code <code className="text-blue-300">{builderInfo.builderCode}</code>.
              </p>

              <div className="flex flex-wrap gap-2">
                {PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => runRebalance(p.prompt, countryCode, respectMultiplier)}
                    disabled={rebalanceLoading}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-blue-500/60 hover:text-white disabled:opacity-60"
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">Mandate Prompt</label>
                <textarea
                  rows={3}
                  value={mandateText}
                  onChange={(e) => { setMandateText(e.target.value); setShareFeedback(''); }}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm text-white focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Beneficiary Jurisdiction</label>
                  <select
                    value={countryCode}
                    onChange={(e) => { setCountryCode(e.target.value); setShareFeedback(''); }}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  >
                    <option value="VN">VN — Vietnam (Eligible Non-US)</option>
                    <option value="SG">SG — Singapore (Eligible Non-US)</option>
                    <option value="GB">GB — United Kingdom (Eligible Non-US)</option>
                    <option value="US">US — United States (Restricted Test)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Multiplier Sizing Mode</label>
                  <select
                    value={respectMultiplier ? 'erc8056' : 'naive'}
                    onChange={(e) => setRespectMultiplier(e.target.value === 'erc8056')}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  >
                    <option value="erc8056">ERC-8056 Multiplier Aware</option>
                    <option value="naive">Naive 1:1 Token Mode (Block Test)</option>
                  </select>
                </div>
              </div>

              <button
                type="button"
                onClick={() => runRebalance(mandateText, countryCode, respectMultiplier)}
                disabled={rebalanceLoading}
                className="w-full rounded-lg bg-blue-600 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:opacity-60"
              >
                {rebalanceLoading ? 'Computing guarded plan…' : 'Solve Rebalance & Prepare Attributed Calldata'}
              </button>
              <button type="button" onClick={copyMandateLink} className="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 hover:border-blue-400">
                <Link2 className="h-4 w-4" aria-hidden="true" /> Copy Shareable Mandate Link
              </button>
              {shareFeedback && <p role="status" className="text-xs text-blue-300">{shareFeedback}</p>}
              {rebalanceError && <p role="alert" className="text-sm text-rose-300">{rebalanceError}</p>}

              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs text-slate-300">
                <div className="mb-1.5 font-semibold text-slate-200">Agent Reasoning Trace</div>
                <ul className="space-y-1">
                  {plan.reasoningSummary.map((line, idx) => (
                    <li key={idx} className="leading-relaxed">
                      • {line}
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="space-y-4 rounded-xl border border-slate-800 bg-[#0D1424] p-5 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-white">
                    Execution Orders ({plan.strategyLabel})
                  </h3>
                  <p className="text-xs text-slate-400">
                    Total Budget: ${plan.totalBudgetUsd.toLocaleString()} · ERC-8021 Code:{' '}
                    <span className="font-mono text-blue-400">{plan.builderCode}</span>
                  </p>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                    plan.allChecksPassed
                      ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border border-rose-500/40 bg-rose-500/15 text-rose-300'
                  }`}
                >
                  {plan.allChecksPassed ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" /> ALL GUARDRAILS PASSED
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="h-3.5 w-3.5" /> POLICY BLOCKED
                    </>
                  )}
                </span>
              </div>

              <div className="space-y-3">
                {plan.allocations.map((alloc, i) => (
                  <div
                    key={`${alloc.symbol}-${i}`}
                    className="rounded-xl border border-slate-800 bg-slate-950/70 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-base font-bold text-white">{alloc.symbol}</span>
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
                          {alloc.weightPct}% · ${alloc.targetNotionalUsd.toFixed(2)}
                        </span>
                        <span className="rounded bg-amber-500/10 px-2 py-0.5 font-mono text-xs text-amber-300">
                          {alloc.multiplier.toFixed(4)}x
                        </span>
                      </div>
                      <span
                        className={`text-xs font-semibold ${
                          alloc.verdict.approved ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {alloc.verdict.approved
                          ? 'READY TO EXECUTE'
                          : `BLOCKED: ${alloc.verdict.violations.join(', ')}`}
                      </span>
                    </div>

                    <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-400 sm:grid-cols-4">
                      <div>
                        Token Qty:{' '}
                        <span className="font-mono text-slate-200">{alloc.rawTokenUnits.toFixed(4)}</span>
                      </div>
                      <div>
                        UI Shares:{' '}
                        <span className="font-mono text-emerald-300">
                          {alloc.shareEquivalentUnits.toFixed(4)}
                        </span>
                      </div>
                      <div>
                        Token NAV:{' '}
                        <span className="font-mono text-slate-200">${alloc.navPriceUsd.toFixed(2)}</span>
                      </div>
                      <div>
                        Share Price:{' '}
                        <span className="font-mono text-slate-200">${alloc.impliedSharePriceUsd.toFixed(2)}</span>
                      </div>
                    </div>

                    {alloc.attributedCalldata && (
                      <div className="mt-2 rounded bg-slate-900/90 p-2 font-mono text-[11px] text-blue-300">
                        ERC-8021 Calldata ({alloc.decodedBuilderCodes.join(', ')}):{' '}
                        <span className="break-all text-slate-400">
                          {alloc.attributedCalldata.slice(0, 66)}...{alloc.attributedCalldata.slice(-52)}
                        </span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'stress' && (
          <div className="space-y-4">
            <LiveWalletVerifier defaultBeneficiary={demoBeneficiary} />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white">
                  Guardrail &amp; Corporate-Action Stress Lab (6 Live Scenarios)
                </h2>
                <p className="text-xs text-slate-400">
                  Verifies deterministic rejection of US trading attempts, naive 1:1 sizing on 8x SNDKc, stale weekend
                  Chainlink feeds, spoofed tickers, and daily spend-cap breaches.
                </p>
              </div>
              <button
                type="button"
                onClick={runStressSuite}
                disabled={stressLoading}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-60"
              >
                {stressLoading ? 'Running Suite...' : 'Re-Run All 6 Stress Tests'}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {scenarios.map((s) => (
                <div
                  key={s.id}
                  className={`rounded-xl border p-4 ${
                    s.verdict.approved
                      ? 'border-emerald-500/40 bg-emerald-950/15'
                      : 'border-rose-500/35 bg-rose-950/10'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">{s.label}</h3>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        s.verdict.approved
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      {s.verdict.approved ? 'APPROVED' : s.verdict.violations.join(', ')}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">{s.description}</p>
                  <div className="mt-3 space-y-1.5 border-t border-slate-800/70 pt-2.5 text-xs">
                    {s.verdict.checks.map((c, idx) => (
                      <div key={idx} className="flex items-start gap-2">
                        {c.passed ? (
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        ) : (
                          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                        )}
                        <span className={c.passed ? 'text-slate-300' : 'font-medium text-rose-300'}>
                          {c.message}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'erc8021' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-4 rounded-xl border border-slate-800 bg-[#0D1424] p-5 lg:col-span-5">
              <h2 className="text-base font-semibold text-white">Registered Base Agent Builder Code</h2>
              <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/80 p-4 text-xs">
                <div>
                  <span className="text-slate-400">Builder Code: </span>
                  <span className="font-mono text-sm font-bold text-blue-400">{builderInfo.builderCode}</span>
                </div>
                <div>
                  <span className="text-slate-400">Agent Wallet: </span>
                  <span className="break-all font-mono text-slate-200">{builderInfo.agentWallet}</span>
                </div>
                <div>
                  <span className="text-slate-400">Data Suffix (ERC-8021): </span>
                  <div className="mt-1 break-all rounded bg-slate-900 p-2 font-mono text-[11px] text-emerald-300">
                    {builderInfo.dataSuffix}
                  </div>
                </div>
              </div>
              <div className="text-xs text-slate-400">
                Registered live via <code className="text-slate-300">POST https://api.base.dev/v1/agents/builder-codes</code>{' '}
                for autonomous B20 agent transaction attribution on Base.
              </div>
            </div>

            <div className="space-y-4 rounded-xl border border-slate-800 bg-[#0D1424] p-5 lg:col-span-7">
              <h2 className="text-base font-semibold text-white">Interactive ERC-8021 Calldata Decoder</h2>
              <textarea
                rows={4}
                value={calldataInput}
                onChange={(e) => setCalldataInput(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-blue-200 focus:border-blue-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={decodeCalldata}
                disabled={decodeLoading}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500"
              >
                {decodeLoading ? 'Decoding...' : 'Decode Trailing ERC-8021 Bytes'}
              </button>

              <div className="rounded-lg border border-slate-800 bg-slate-950/80 p-4 font-mono text-xs">
                <div>
                  Magic Trailer (8021...8021):{' '}
                  <span className={decodedResult.hasMagicTrailer ? 'text-emerald-400' : 'text-rose-400'}>
                    {String(decodedResult.hasMagicTrailer)}
                  </span>
                </div>
                <div className="mt-1">
                  Schema ID: <span className="text-slate-200">{String(decodedResult.schemaId)}</span> · Length:{' '}
                  <span className="text-slate-200">{decodedResult.codesLengthBytes} bytes</span>
                </div>
                <div className="mt-1">
                  Decoded Builder Codes:{' '}
                  <span className="font-bold text-blue-400">
                    {decodedResult.codes.length > 0 ? decodedResult.codes.join(', ') : 'None'}
                  </span>
                </div>
                {decodedResult.rawSuffixHex && (
                  <div className="mt-2 break-all text-[11px] text-slate-400">
                    Raw Suffix: {decodedResult.rawSuffixHex}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Compliance Footer per Base Stocks Maxxing Section 6.7 */}
      <footer className="mt-10 border-t border-slate-800/80 bg-[#0B111E] py-6 text-xs text-slate-400">
        <div className="mx-auto max-w-7xl space-y-1 px-6">
          <p className="font-medium text-slate-300">
            Compliance &amp; Non-Solicitation Notice (Base Stocks Maxxing Season)
          </p>
          <p>
            StockGuard Base is an open-source technical policy &amp; research workbench for Base B20 tokenized-stock
            reference infrastructure. It does not offer, sell, or solicit any security, does not provide financial or
            legal advice, does not confer shareholder voting rights, and blocks US-jurisdiction execution in line with
            Coinbase B20 eligibility requirements.
          </p>
        </div>
      </footer>
    </div>
  );
}
