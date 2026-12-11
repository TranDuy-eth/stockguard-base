'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { FlaskConical, Wallet } from 'lucide-react';
import { isAddress, keccak256, type Address, type EIP1193Provider, type Hex } from 'viem';
import { BASE_BUILDER_CODE } from '@/constants/builderCode';
import { appendBuilderAttribution } from '@/lib/erc8021';
import type { OnchainSimulation } from '@/lib/onchainSimulation';

const BASE_CHAIN_ID = '0x2105';
const field = 'w-full rounded-lg border border-slate-700 bg-[#070B12] px-3 py-2.5 text-sm text-white focus:border-blue-400 focus:outline-none';
const secondaryButton = 'inline-flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm font-medium text-slate-200 hover:border-blue-400 disabled:opacity-50';

function injectedWallet() {
  return (window as Window & { ethereum?: EIP1193Provider }).ethereum;
}

export default function LiveWalletVerifier({ defaultBeneficiary = '' }: { defaultBeneficiary?: string }) {
  const [account, setAccount] = useState<Address>();
  const [chainId, setChainId] = useState<string>();
  const [pastedAddress, setPastedAddress] = useState(defaultBeneficiary);
  const [symbol, setSymbol] = useState('SNDKc');
  const [notionalUsd, setNotionalUsd] = useState('100');
  const [useNaiveMultiplier, setUseNaiveMultiplier] = useState(false);
  const [result, setResult] = useState<OnchainSimulation>();
  const [pending, setPending] = useState<'connect' | 'switch' | 'simulate' | 'send'>();
  const [error, setError] = useState('');
  const [sentHash, setSentHash] = useState<Hex>();
  const beneficiary = pastedAddress.trim() || account || '';

  useEffect(() => {
    const provider = injectedWallet();
    if (!provider) return;
    let mounted = true;
    const updateAccounts = (accounts: readonly Address[]) => setAccount(accounts[0]);
    provider.on?.('accountsChanged', updateAccounts);
    provider.on?.('chainChanged', setChainId);
    void Promise.all([provider.request({ method: 'eth_accounts' }), provider.request({ method: 'eth_chainId' })])
      .then(([accounts, chain]) => {
        if (mounted) {
          updateAccounts(accounts);
          setChainId(chain);
        }
      }).catch(() => {});
    return () => {
      mounted = false;
      provider.removeListener?.('accountsChanged', updateAccounts);
      provider.removeListener?.('chainChanged', setChainId);
    };
  }, []);

  async function walletAction(action: 'connect' | 'switch' | 'send') {
    setError('');
    const provider = injectedWallet();
    if (!provider) {
      setError('No browser wallet detected. Paste a Base address to run the simulation.');
      return;
    }
    setPending(action);
    try {
      if (action === 'connect') {
        const accounts = await provider.request({ method: 'eth_requestAccounts' });
        setAccount(accounts[0]);
      } else if (action === 'switch') {
        try {
          await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: BASE_CHAIN_ID }] });
        } catch (switchError) {
          if ((switchError as { code?: number })?.code !== 4902) throw switchError;
          await provider.request({ method: 'wallet_addEthereumChain', params: [{
            chainId: BASE_CHAIN_ID,
            chainName: 'Base',
            nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
            rpcUrls: ['https://mainnet.base.org'],
            blockExplorerUrls: ['https://basescan.org'],
          }] });
          await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: BASE_CHAIN_ID }] });
        }
      } else if (result && account) {
        const [chain, accounts] = await Promise.all([
          provider.request({ method: 'eth_chainId' }), provider.request({ method: 'eth_accounts' }),
        ]);
        if (Number(chain) !== Number(BASE_CHAIN_ID) || accounts[0]?.toLowerCase() !== account.toLowerCase()) {
          throw new Error('Select your connected account on Base Mainnet before sending.');
        }
        const code = await provider.request({ method: 'eth_getCode', params: [account, 'latest'] });
        if (code !== '0x') throw new Error('Sending a proof to yourself requires a wallet address without deployed code.');
        const data = appendBuilderAttribution(keccak256(result.preparedCalldataWithErc8021));
        const hash = await provider.request({
          method: 'eth_sendTransaction', params: [{ from: account, to: account, value: '0x0', data }],
        });
        setSentHash(hash);
      }
      if (action !== 'send') setChainId(await provider.request({ method: 'eth_chainId' }));
    } catch (walletError) {
      setError(walletError instanceof Error ? walletError.message : 'The wallet could not complete the request.');
    } finally {
      setPending(undefined);
    }
  }

  async function simulate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setResult(undefined);
    if (!isAddress(beneficiary, { strict: false })) {
      setError('Connect a wallet or enter a valid Base beneficiary address.');
      return;
    }
    setPending('simulate');
    try {
      const response = await fetch('/api/onchain-simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ beneficiary, symbol, notionalUsd, useNaiveMultiplier }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? 'Simulation unavailable.');
      setResult(body);
    } catch (simulationError) {
      setError(simulationError instanceof Error ? simulationError.message : 'Simulation unavailable.');
    } finally {
      setPending(undefined);
    }
  }

  return (
    <section className="min-w-0 space-y-5 rounded-2xl border border-slate-800 bg-[#0D1424] p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
            <FlaskConical className="h-5 w-5 text-blue-400" aria-hidden="true" /> Live wallet verifier
          </h2>
          <p className="mt-1 text-sm text-slate-400">Run the vault’s guardrails against current Base Mainnet state with any beneficiary address.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!account ? (
            <button type="button" onClick={() => walletAction('connect')} disabled={!!pending} className={secondaryButton}>
              <Wallet className="h-4 w-4" aria-hidden="true" /> {pending === 'connect' ? 'Connecting…' : 'Connect wallet'}
            </button>
          ) : (
            <>
              <span className="rounded-lg bg-slate-950 px-3 py-2 font-mono text-xs text-slate-300" title={account}>
                {account.slice(0, 8)}…{account.slice(-4)} · {Number(chainId) === Number(BASE_CHAIN_ID) ? 'Base Mainnet' : 'Wallet connected'}
              </span>
              {Number(chainId) !== Number(BASE_CHAIN_ID) && (
                <button type="button" onClick={() => walletAction('switch')} disabled={!!pending} className={secondaryButton}>Switch to Base</button>
              )}
            </>
          )}
        </div>
      </div>

      <form onSubmit={simulate}>
        <fieldset disabled={!!pending} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="grid gap-1 text-xs font-medium text-slate-300 sm:col-span-2 lg:col-span-3">
            Beneficiary address
            <input className={`${field} font-mono`} value={pastedAddress} placeholder={account || '0x…'} maxLength={42}
              onChange={(event) => { setPastedAddress(event.target.value); setResult(undefined); }} spellCheck={false} autoComplete="off" />
          </label>
          {account && pastedAddress && (
            <button type="button" className="justify-self-start text-sm text-blue-300 hover:underline sm:col-span-2 lg:col-span-3"
              onClick={() => { setPastedAddress(''); setResult(undefined); }}>Use connected wallet address</button>
          )}
          <label className="grid gap-1 text-xs font-medium text-slate-300">
            B20 asset
            <select className={field} value={symbol} onChange={(event) => { setSymbol(event.target.value); setResult(undefined); }}>
              <option value="SNDKc">SNDKc (8.0x)</option><option value="NVDAc">NVDAc</option>
            </select>
          </label>
          <label className="grid gap-1 text-xs font-medium text-slate-300">
            Sizing mode
            <select className={field} value={String(useNaiveMultiplier)}
              onChange={(event) => { setUseNaiveMultiplier(event.target.value === 'true'); setResult(undefined); }}>
              <option value="false">ERC-8056 Multiplier-Safe</option><option value="true">Naive 1.0x Trap</option>
            </select>
          </label>
          <label className="grid gap-1 text-xs font-medium text-slate-300">
            Notional USD
            <input className={field} type="number" min="0.00000001" step="0.00000001" required value={notionalUsd}
              onChange={(event) => { setNotionalUsd(event.target.value); setResult(undefined); }} />
          </label>
          <button className="justify-self-start rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-60" type="submit">
            {pending === 'simulate' ? 'Calling Base RPC…' : 'Run live eth_call'}
          </button>
        </fieldset>
      </form>

      {error && <p role="alert" className="break-words text-sm text-rose-300">{error}</p>}
      {result && (
        <div className="space-y-4 rounded-xl border border-slate-800 bg-[#070B12] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2" role="status">
            <p className={`font-semibold ${result.reverted ? 'text-rose-300' : 'text-emerald-300'}`}>
              {result.reverted ? `Reverted · ${result.errorName}` : 'Vault call passed'}
            </p>
            <p className="font-mono text-xs text-slate-400">Block {result.blockNumber}</p>
          </div>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            {[
              ['Live multiplier', result.liveMultiplier === null ? 'Unavailable' : `${result.liveMultiplier}x`],
              ['Expected multiplier', `${result.expectedMultiplier}x`],
              ['NAV per token', result.navPriceUsd === null ? 'Unavailable' : `$${result.navPriceUsd}`],
              ['Raw tokens', result.rawTokens],
              ['UI shares', result.uiShareAmount ?? 'Unavailable'],
              ['Asset / beneficiary', `${result.allowedAsset ? 'Allowlisted' : 'Unlisted'} / ${result.restrictedBeneficiary ? 'Restricted' : 'Unflagged'}`],
            ].map(([label, value]) => (
              <div key={label}><dt className="text-xs text-slate-400">{label}</dt><dd className="break-words font-mono text-slate-100">{value}</dd></div>
            ))}
          </dl>
          <p className="break-all text-xs text-slate-400">Simulated caller <code className="text-slate-200">{result.caller}</code></p>
          <details>
            <summary className="cursor-pointer text-sm font-medium text-blue-300">Inspect ERC-8021 calldata · {result.builderCode}</summary>
            <code className="mt-2 block break-all rounded-lg bg-slate-950 p-3 text-xs text-blue-100">{result.preparedCalldataWithErc8021}</code>
          </details>
          <p className="text-xs text-slate-400">Send a zero-value transaction to yourself with the calldata hash and {BASE_BUILDER_CODE}. Your wallet pays Base gas.</p>
          <button type="button" className={secondaryButton} disabled={!!pending || !account || Number(chainId) !== Number(BASE_CHAIN_ID)}
            onClick={() => walletAction('send')}>{pending === 'send' ? 'Waiting for wallet…' : 'Send tagged proof to myself'}</button>
        </div>
      )}
      {sentHash && (
        <p role="status" className="break-all text-sm text-emerald-300">
          Transaction submitted. <a className="underline" href={`/proof?hash=${encodeURIComponent(sentHash)}#verify-transaction`}>Verify on the proof ledger</a> after Base confirms it.
        </p>
      )}
    </section>
  );
}
