import { Suspense } from 'react';
import Link from 'next/link';
import { ArrowLeft, ExternalLink, ShieldCheck } from 'lucide-react';
import LiveWalletVerifier from '@/components/LiveWalletVerifier';
import ProofLedgerClient from '@/components/ProofLedgerClient';
import { getRecordedProofs, proofLinks, readLiveVaultState } from '@/lib/onchainProofs';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Base Mainnet Proof Ledger | StockGuard Base' };

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

async function LiveVaultPolicy() {
  const { owner, policy } = await readLiveVaultState();
  if (!policy) return <p className="text-sm text-amber-200">Live owner and policy are temporarily unavailable. Refresh to retry Base RPC.</p>;
  return (
    <dl className="grid gap-x-5 gap-y-3 text-sm sm:grid-cols-3">
      <div className="sm:col-span-3"><dt className="text-slate-400">Live owner</dt><dd className="break-all font-mono text-slate-100">{owner}</dd></div>
      <div><dt className="text-slate-400">Session active flag</dt><dd>{policy.active ? 'Active' : 'Inactive'}</dd></div>
      <div><dt className="text-slate-400">Recorded daily spend</dt><dd>{usd.format(policy.spentTodayUsd)} / {usd.format(policy.dailyUsdCap)}</dd></div>
      <div><dt className="text-slate-400">Session expires</dt><dd>{new Date(policy.expiresAt * 1000).toISOString().replace('T', ' ').replace('.000Z', ' UTC')}</dd></div>
      <div><dt className="text-slate-400">Max NAV age</dt><dd>{policy.maxStalenessSeconds.toLocaleString('en-US')} seconds</dd></div>
      <div><dt className="text-slate-400">Max multiplier drift</dt><dd>{policy.maxMultiplierDriftBps} bps</dd></div>
    </dl>
  );
}

export default async function ProofPage({ searchParams }: { searchParams: Promise<{ hash?: string | string[] }> }) {
  const proofs = getRecordedProofs();
  const links = proofLinks();
  const { hash } = await searchParams;
  const referenceLinks = [
    ['BaseScan', links.basescanContractUrl],
    ['Blockscout', links.blockscoutVerifiedUrl],
    [`Sourcify ${proofs.verification.sourcify.match}`, links.sourcifyUrl],
    [`ERC-8004 Agent #${proofs.erc8004.agentId}`, links.erc8004ScanUrl],
  ];

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-8 sm:py-12">
      <nav className="flex justify-between text-sm text-blue-300">
        <Link href="/" className="inline-flex items-center gap-2 hover:underline"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> StockGuard Base</Link>
        <a className="hover:underline" href="/llms.txt">llms.txt</a>
      </nav>
      <header className="space-y-2 border-b border-slate-800 pb-6">
        <p className="flex items-center gap-2 font-mono text-xs text-blue-300"><ShieldCheck className="h-4 w-4" aria-hidden="true" /> Base Mainnet / {proofs.chainId}</p>
        <h1 className="text-3xl font-bold tracking-tight text-white sm:text-5xl">On-chain proof ledger</h1>
        <p className="max-w-2xl text-slate-400">Read the deployed policy and verify transaction receipts, builder attribution, and event arguments directly on Base.</p>
      </header>
      <section className="space-y-5 rounded-2xl border border-slate-800 bg-[#0D1424] p-5 sm:p-6">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-white">StockGuardPolicyVault</h2>
          <code className="block break-all text-sm text-blue-200">{proofs.vault}</code>
          <p className="break-all text-sm text-slate-400">Scoped agent <code className="text-slate-300">{proofs.agentWallet}</code></p>
        </div>
        <div className="flex flex-wrap gap-2">
          {referenceLinks.map(([label, url]) => (
            <a key={url} href={url} target="_blank" rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:border-blue-400">
              {label} <ExternalLink className="h-3.5 w-3.5 text-blue-300" aria-hidden="true" />
            </a>
          ))}
        </div>
        <div className="border-t border-slate-800 pt-4">
          <Suspense fallback={<p role="status" className="text-sm text-slate-400">Reading owner and agent policy from Base RPC…</p>}>
            <LiveVaultPolicy />
          </Suspense>
        </div>
      </section>
      <ProofLedgerClient transactions={proofs.txs} initialHash={typeof hash === 'string' ? hash.slice(0, 128) : ''} />
      <section className="space-y-3 rounded-2xl border border-slate-800 bg-[#0D1424] p-5 sm:p-6">
        <h2 className="text-lg font-semibold text-white">Recorded revert proofs</h2>
        <p className="text-sm text-slate-400">Each row records a historical Base <code>eth_call</code> and the custom error it returned.</p>
        <ul className="grid gap-2 sm:grid-cols-2">
          {proofs.reverts.map((revert) => (
            <li key={revert.error} className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2 text-sm">
              <code className="break-all text-rose-300">{revert.error}</code>
              <p className="text-slate-300">{revert.label}</p>
            </li>
          ))}
        </ul>
      </section>
      <LiveWalletVerifier defaultBeneficiary={proofs.beneficiary} />
    </main>
  );
}
