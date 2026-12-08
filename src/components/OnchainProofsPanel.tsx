import React from 'react';
import { ExternalLink, ShieldCheck } from 'lucide-react';
import proofs from '../../data/base-mainnet-proofs.json';

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const tx = (h: string) => `https://basescan.org/tx/${h}`;

export default function OnchainProofsPanel() {
  const vault = proofs.vault;
  const agentId = proofs.erc8004.agentId;
  const rebalances = proofs.txs.filter((t) => t.label.startsWith('executeGuardedRebalance'));
  return (
    <section
      aria-label="Verified Base Mainnet proofs"
      className="mx-auto mt-6 max-w-7xl rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-6 py-4"
    >
      <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-emerald-300">
        <ShieldCheck className="h-4 w-4" />
        Verified Base Mainnet Proofs (chain 8453)
      </div>
      <div className="mt-3 grid gap-3 text-xs text-slate-300 md:grid-cols-2 lg:grid-cols-4">
        <div>
          <div className="text-slate-400">StockGuardPolicyVault (source-verified)</div>
          <div className="font-mono text-slate-100">{short(vault)}</div>
          <div className="mt-1 flex flex-wrap gap-2">
            <a className="inline-flex items-center gap-1 text-blue-400 hover:underline" href={`https://basescan.org/address/${vault}#code`} target="_blank" rel="noopener noreferrer">
              BaseScan <ExternalLink className="h-3 w-3" />
            </a>
            <a className="inline-flex items-center gap-1 text-blue-400 hover:underline" href={proofs.verification.blockscoutUrl} target="_blank" rel="noopener noreferrer">
              Blockscout <ExternalLink className="h-3 w-3" />
            </a>
            <a className="inline-flex items-center gap-1 text-blue-400 hover:underline" href={proofs.verification.sourcify.url} target="_blank" rel="noopener noreferrer">
              Sourcify ({proofs.verification.sourcify.match}) <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
        <div>
          <div className="text-slate-400">ERC-8004 agent identity</div>
          <div className="font-mono text-slate-100">Agent #{agentId}</div>
          <a className="inline-flex items-center gap-1 text-blue-400 hover:underline" href={`https://www.8004scan.io/agents/base/${agentId}`} target="_blank" rel="noopener noreferrer">
            8004scan <ExternalLink className="h-3 w-3" />
          </a>
        </div>
        <div>
          <div className="text-slate-400">Two distinct roles</div>
          <div className="font-mono text-slate-100">Admin {short(proofs.policyAdmin)}</div>
          <div className="font-mono text-slate-100">Agent {short(proofs.agentWallet)}</div>
        </div>
        <div>
          <div className="text-slate-400">Guarded rebalances (ERC-8021 {proofs.builderCode})</div>
          <div className="flex flex-col">
            {rebalances.map((t) => (
              <a key={t.hash} className="font-mono text-blue-400 hover:underline" href={tx(t.hash)} target="_blank" rel="noopener noreferrer">
                {short(t.hash)} · {t.label.replace('executeGuardedRebalance ', '')}
              </a>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-3 text-xs text-slate-400">
        On-chain revert proofs: {proofs.reverts.map((r) => r.error).join(' · ')}. Scope: non-custodial policy and daily
        spend-cap attestation against live Coinbase B20 (ERC-8056) and Chainlink NAV contracts; it does not custody
        tokenized equities. Live state: <a className="text-blue-400 hover:underline" href="/api/onchain-proofs">/api/onchain-proofs</a>.
      </div>
    </section>
  );
}
