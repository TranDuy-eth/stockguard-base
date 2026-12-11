'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { ExternalLink, Radio } from 'lucide-react';
import type { VerifiedBaseTransaction } from '@/lib/txVerifier';

type RecordedTransaction = { hash: string; label: string; block: number; erc8021: boolean };
type Verification = { pending: true } | { result: VerifiedBaseTransaction } | { error: string };

const verifyButton = 'inline-flex items-center justify-center gap-2 rounded-lg border border-blue-500/40 bg-blue-500/10 px-3 py-2 text-sm font-medium text-blue-200 hover:bg-blue-500/20 disabled:opacity-50';

async function requestVerification(hash: string, signal?: AbortSignal): Promise<Verification> {
  try {
    const response = await fetch(`/api/verify-tx?hash=${encodeURIComponent(hash)}`, { signal, cache: 'no-store' });
    const body = await response.json();
    if (!response.ok) return { error: body.error ?? 'Verification failed. Try again.' };
    return { result: body };
  } catch {
    return { error: 'Could not reach the verification service. Try again.' };
  }
}

function VerificationResult({ verification }: { verification?: Verification }) {
  if (!verification) return null;
  if ('pending' in verification) return <p role="status" className="text-sm text-slate-400">Reading the transaction and receipt from Base…</p>;
  if ('error' in verification) return <p role="alert" className="text-sm text-rose-300">{verification.error}</p>;

  const { result } = verification;
  return (
    <div className="space-y-3 rounded-xl border border-slate-800 bg-[#070B12] p-4">
      <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span className={`font-semibold ${result.status === 'success' ? 'text-emerald-300' : 'text-rose-300'}`}>
          {result.status === 'success' ? 'Success' : 'Reverted'}
        </span>
        <span className="font-mono text-slate-300">Block {BigInt(result.blockNumber).toLocaleString('en-US')}</span>
        <a href={result.basescanUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-blue-300 hover:underline">
          BaseScan <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </div>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div><dt className="text-xs text-slate-400">From</dt><dd className="break-all font-mono text-slate-200">{result.from}</dd></div>
        <div><dt className="text-xs text-slate-400">To</dt><dd className="break-all font-mono text-slate-200">{result.to ?? 'Contract creation'}</dd></div>
      </dl>
      <p className="text-sm text-slate-300">
        ERC-8021 <code className="ml-1 break-all text-blue-300">{result.erc8021.codes.join(', ') || (result.erc8021.hasMagicTrailer ? 'Trailer found, no schema-0 codes decoded' : 'No attribution trailer')}</code>
      </p>
      {result.decodedEvents.length ? (
        <ul className="space-y-2">
          {result.decodedEvents.map((event, index) => (
            <li key={`${event.eventName}-${index}`} className="rounded-lg border border-slate-800 px-3 py-2 text-sm">
              <p className="font-semibold text-slate-100">{event.eventName} <span className="ml-1 font-normal text-slate-400">{event.source}</span></p>
              <dl className="mt-1 grid gap-x-4 gap-y-1 font-mono text-xs sm:grid-cols-[max-content_minmax(0,1fr)]">
                {Object.entries(event.args).map(([key, value]) => (
                  <div key={key} className="sm:contents"><dt className="text-slate-400">{key}</dt><dd className="break-all text-slate-200">{String(value)}</dd></div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      ) : <p className="text-xs text-slate-400">No matching vault or ERC-8004 registry events in this receipt.</p>}
    </div>
  );
}

function RecordedRow({ transaction }: { transaction: RecordedTransaction }) {
  const [verification, setVerification] = useState<Verification>();
  async function verify() {
    setVerification({ pending: true });
    setVerification(await requestVerification(transaction.hash));
  }
  return (
    <li className="min-w-0 space-y-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-semibold text-white">{transaction.label}</h3>
          <p className="text-xs text-slate-400">Recorded block {transaction.block.toLocaleString('en-US')}{transaction.erc8021 && ' · ERC-8021 tagged'}</p>
        </div>
        <button type="button" onClick={verify} disabled={!!verification && 'pending' in verification} className={verifyButton}>
          <Radio className="h-4 w-4" aria-hidden="true" /> Verify Live on Base RPC
        </button>
      </div>
      <a className="block break-all font-mono text-xs text-blue-300 hover:underline" target="_blank" rel="noreferrer"
        href={`https://basescan.org/tx/${transaction.hash}`}>{transaction.hash}</a>
      <VerificationResult verification={verification} />
    </li>
  );
}

export default function ProofLedgerClient({ transactions, initialHash }: { transactions: RecordedTransaction[]; initialHash: string }) {
  const [hash, setHash] = useState(initialHash);
  const [verification, setVerification] = useState<Verification>();
  const pending = !!verification && 'pending' in verification;

  useEffect(() => {
    if (!initialHash) return;
    const controller = new AbortController();
    setVerification({ pending: true });
    void requestVerification(initialHash, controller.signal).then((value) => {
      if (!controller.signal.aborted) setVerification(value);
    });
    return () => controller.abort();
  }, [initialHash]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setVerification({ pending: true });
    setVerification(await requestVerification(hash.trim()));
  }

  return (
    <>
      <section id="verify-transaction" className="min-w-0 space-y-4 rounded-2xl border border-slate-800 bg-[#0D1424] p-5 sm:p-6">
        <h2 className="text-lg font-semibold text-white">Verify a Base transaction</h2>
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
          <label className="grid min-w-0 flex-1 basis-60 gap-1 text-sm text-slate-300">
            Transaction hash
            <input value={hash} disabled={pending} onChange={(event) => { setHash(event.target.value); setVerification(undefined); }}
              className="w-full rounded-lg border border-slate-700 bg-[#070B12] px-3 py-2 font-mono text-sm text-white focus:border-blue-400 focus:outline-none"
              placeholder="0x…" autoComplete="off" spellCheck={false} required />
          </label>
          <button className={verifyButton} disabled={pending} type="submit"><Radio className="h-4 w-4" aria-hidden="true" /> Verify Live on Base RPC</button>
        </form>
        <VerificationResult verification={verification} />
      </section>
      <section className="min-w-0 overflow-hidden rounded-2xl border border-slate-800 bg-[#0D1424]">
        <h2 className="border-b border-slate-800 p-5 text-lg font-semibold text-white">Recorded transactions <span className="ml-1 text-sm font-normal text-slate-400">{transactions.length}</span></h2>
        <ol className="divide-y divide-slate-800">
          {transactions.map((transaction) => <RecordedRow key={transaction.hash} transaction={transaction} />)}
        </ol>
      </section>
    </>
  );
}
