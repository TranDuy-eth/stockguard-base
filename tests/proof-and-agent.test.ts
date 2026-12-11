import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeAbiParameters, encodeErrorResult, encodeEventTopics, getAddress, parseAbi, toFunctionSelector, zeroAddress, type Address, type Hex, type Log } from 'viem';
import { GET as verifyGet, OPTIONS as verifyOptions, POST as verifyPost } from '@/app/api/verify-tx/route';
import { POST as simulatePost } from '@/app/api/onchain-simulate/route';
import { GET as llmsGet } from '@/app/llms.txt/route';
import { appendBuilderAttribution, decodeErc8021Suffix } from '@/lib/erc8021';
import { DEFAULT_POLICY_CONFIG, evaluateStockGuardrails } from '@/lib/guardrails';
import { buildLlmsTxt } from '@/lib/llmsContent';
import { parseSimulationInput, simulateBaseRebalance } from '@/lib/onchainSimulation';
import { ERC8004_REGISTRY, getRecordedProofs } from '@/lib/onchainProofs';
import { buildAgentRebalancePlan, parseMandateAllocations } from '@/lib/portfolioAgent';
import { getSnapshotTokens, normalizeB20Token } from '@/lib/tokenizedStocks';
import { ERC8004_TRANSFER_ABI, VAULT_EVENT_ABI, decodeVaultAndRegistryLogs, isValidTxHash, verifyBaseTransaction } from '@/lib/txVerifier';

const proofs = getRecordedProofs();
const vault = getAddress(proofs.vault);
const agent = getAddress(proofs.agentWallet);
const beneficiary = getAddress(proofs.beneficiary);
const tokens = getSnapshotTokens();
const sndk = tokens.find(({ symbol }) => symbol === 'SNDKc')!;
const nvda = tokens.find(({ symbol }) => symbol === 'NVDAc')!;
const hash = `0x${'af'.repeat(32)}` as Hex;
const origin = 'https://stockguard.test';
const rpcUrl = 'https://base-rpc.test';
const recordedRebalance = proofs.txs[7].hash as Hex;

function log(address: Address, topics: ReadonlyArray<Hex | Hex[] | null>, data: Hex = '0x') {
  return { address, topics: [...topics] as Log['topics'], data };
}

const revoked = log(vault, encodeEventTopics({ abi: VAULT_EVENT_ABI, eventName: 'PolicyRevoked', args: { agent } }));
const rebalance = log(vault, encodeEventTopics({ abi: VAULT_EVENT_ABI, eventName: 'RebalanceExecuted', args: { agent, b20Asset: sndk.contractAddress } }),
  encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }], [50_000_000n, 400_000_000n, 76_132_659_784n]));
const transfer = log(ERC8004_REGISTRY, encodeEventTopics({ abi: ERC8004_TRANSFER_ABI, eventName: 'Transfer', args: { from: zeroAddress, to: agent, tokenId: 1234479n } }));

describe('Base transaction hashes', () => {
  it.each([hash, `0x${'AF'.repeat(32)}`, `0x${'0'.repeat(64)}`])('accepts %s', (value) => {
    expect(isValidTxHash(value)).toBe(true);
  });
  it.each([
    '', '0x', hash.slice(2), `0X${hash.slice(2)}`, hash.slice(0, -1), `${hash}0`,
    `${hash.slice(0, -1)}g`, ` ${hash}`, `${hash}\n`, `${hash}\t`,
  ])('rejects malformed hash %j', (value) => {
    expect(isValidTxHash(value)).toBe(false);
  });
});

describe('Vault and registry events', () => {
  it('decodes PolicyGranted without narrowing the uints', () => {
    const entry = log(vault, encodeEventTopics({ abi: VAULT_EVENT_ABI, eventName: 'PolicyGranted', args: { agent } }),
      encodeAbiParameters([{ type: 'uint256' }, { type: 'uint64' }], [250_000_000_000n, 18_446_744_073_709_551_615n]));
    expect(decodeVaultAndRegistryLogs([entry])).toEqual([{
      address: vault, source: 'StockGuardPolicyVault', eventName: 'PolicyGranted',
      args: { agent, dailyUsdCap: '250000000000', expiresAt: '18446744073709551615' },
    }]);
  });

  it('decodes a revocation with a lowercase emitter address', () => {
    const entry = { ...revoked, address: vault.toLowerCase() as Address };
    expect(decodeVaultAndRegistryLogs([entry])[0]).toMatchObject({ eventName: 'PolicyRevoked', args: { agent } });
  });

  it.each([true, false])('decodes B20AssetConfigured when allowed is %s', (allowed) => {
    const entry = log(vault, encodeEventTopics({ abi: VAULT_EVENT_ABI, eventName: 'B20AssetConfigured', args: { asset: sndk.contractAddress, navFeed: sndk.navFeedAddress! } }),
      encodeAbiParameters([{ type: 'bool' }], [allowed]));
    expect(decodeVaultAndRegistryLogs([entry])[0]).toMatchObject({
      eventName: 'B20AssetConfigured', args: { asset: getAddress(sndk.contractAddress), navFeed: getAddress(sndk.navFeedAddress!), allowed },
    });
  });

  it('decodes 0.5 SNDKc at 8x as 4 UI shares with the eight-decimal token NAV', () => {
    const [event] = decodeVaultAndRegistryLogs([rebalance]);
    expect(event).toMatchObject({
      eventName: 'RebalanceExecuted', args: {
        agent, b20Asset: getAddress(sndk.contractAddress), rawAmount: '50000000', uiShareAmount: '400000000',
        navPriceUsdE8: '76132659784', rawTokens: '0.5', uiShares: '4', navUsd: '761.32659784',
      },
    });
    expect(JSON.parse(JSON.stringify(event))).toEqual(event);
  });

  it('decodes ERC-8004 mint Transfer and preserves log order', () => {
    const [mint, revocation] = decodeVaultAndRegistryLogs([transfer, revoked]);
    expect(mint).toEqual({ address: ERC8004_REGISTRY, source: 'ERC-8004', eventName: 'Transfer', args: { from: zeroAddress, to: agent, tokenId: '1234479' } });
    expect(revocation.eventName).toBe('PolicyRevoked');
  });

  it.each([
    ['unrelated emitter', { ...revoked, address: beneficiary }],
    ['Transfer emitted by the vault', { ...transfer, address: vault }],
    ['vault event emitted by the registry', { ...revoked, address: ERC8004_REGISTRY }],
    ['unknown event signature', log(vault, [hash])],
    ['empty topics', log(vault, [])],
    ['missing indexed argument', log(vault, revoked.topics.slice(0, 1))],
    ['surplus indexed argument', log(vault, [...revoked.topics, hash])],
    ['short indexed argument', log(vault, [revoked.topics[0]!, '0x00'])],
    ['missing non-indexed arguments', { ...rebalance, data: '0x' as Hex }],
    ['unexpected event data', { ...revoked, data: hash }],
  ] satisfies Array<[string, Pick<Log, 'address' | 'topics' | 'data'>]>)('skips %s and keeps the next valid event', (_, entry) => {
    expect(decodeVaultAndRegistryLogs([entry, transfer]).map(({ eventName }) => eventName)).toEqual(['Transfer']);
  });
});

describe('Agent-readable documentation', () => {
  const content = buildLlmsTxt(`${origin}/`);
  it.each([proofs.vault, ERC8004_REGISTRY, '#1234479', 'bc_xqqwd4jb', '8453', 'exact_match', recordedRebalance])('includes %s', (value) => {
    expect(content).toContain(value);
  });
  it.each(['/proof', '/api/onchain-proofs', '/api/verify-tx', '/api/onchain-simulate', '/api/mcp'])('links to %s', (path) => {
    expect(content).toContain(`](${origin}${path})`);
  });
  it('serves UTF-8 plain text with GET and POST verification commands', async () => {
    const response = llmsGet(new Request(`${origin}/llms.txt`));
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await response.text()).toContain(`curl -s '${origin}/api/verify-tx?hash=${recordedRebalance}'`);
    expect(content).toContain(`-d '{"hash":"${recordedRebalance}"}'`);
  });
});

describe('ERC-8056 normalization', () => {
  it.each([[0.25, 2.5, 400], [1.0005, 10.005, 99.9500249875], [8, 80, 12.5], [20, 200, 5]])(
    'normalizes %sx multiplier', (multiplier, totalShares, usdPerShare) => {
      const token = normalizeB20Token({ contract_address: sndk.contractAddress, symbol: 'SNDKc', name: 'Sandisk',
        multiplier, total_supply: 10, nav_price: 100 }, null, 'snapshot-fallback');
      expect(token.multiplier).toBe(multiplier);
      expect(token.shareEquivalentSupply).toBeCloseTo(totalShares, 9);
      expect(token.impliedSharePriceUsd).toBeCloseTo(usdPerShare, 9);
    },
  );
});

describe('Mandate parser boundaries', () => {
  it.each([
    ['Allocate $0 into SNDKc', undefined, 0],
    ['Allocate $5,000,000 into SNDKc', undefined, 5_000_000],
    ['Allocate $2,345.67 into NVDAc', undefined, 2345.67],
    ['Allocate $250 into NVDAc', 0, 0],
    ['Allocate $250 into NVDAc', Infinity, 250],
    ['Allocate funds into NVDAc', undefined, 1000],
  ] as const)('parses budget for %s (override %s)', (text, override, budget) => {
    expect(parseMandateAllocations(text, override, tokens).budgetUsd).toBe(budget);
  });

  it('combines repeated weighted tickers case-insensitively', () => {
    expect(parseMandateAllocations('$100 NVDAc 20%, nvdac 30%, SNDKc 50%', undefined, tokens).targets).toEqual([
      { symbol: 'NVDAc', weightPct: 50 }, { symbol: 'SNDKc', weightPct: 50 },
    ]);
  });

  it('assigns each distinct bare ticker an even share', () => {
    expect(parseMandateAllocations('$100 NVDAc, NVDAc, SNDKc', undefined, tokens).targets).toEqual([
      { symbol: 'NVDAc', weightPct: 50 }, { symbol: 'SNDKc', weightPct: 50 },
    ]);
  });

  it('keeps an unknown ticker visible so the allowlist can reject it', () => {
    const plan = buildAgentRebalancePlan('$500 XYZc 100%', tokens, { nowMs: 0 });
    expect(plan.allocations[0]).toMatchObject({ symbol: 'XYZc', attributedCalldata: null, verdict: { violations: ['UNVERIFIED_ASSET_CONTRACT'] } });
  });

  it('emits no attributed calldata for a zero budget', () => {
    const plan = buildAgentRebalancePlan('$0 NVDAc 100%', tokens, { nowMs: Date.parse(nvda.navUpdatedAt!) });
    expect(plan.allChecksPassed).toBe(false);
    expect(plan.allocations[0].attributedCalldata).toBeNull();
  });
});

describe('Cumulative guardrails and expiry', () => {
  const nowMs = Date.parse('2026-12-04T06:05:00Z');
  const registry = new Set([sndk.contractAddress.toLowerCase()]);
  const policy = { ...DEFAULT_POLICY_CONFIG, dailySpendCapUsd: 1000, spentTodayUsd: 250 };
  const order = { asset: sndk, requestedSymbol: 'SNDKc', requestedContractAddress: sndk.contractAddress, orderNotionalUsd: 250, nowMs };

  it('allows multiple legs through the exact cap and blocks the next cent', () => {
    let spentTodayUsd = policy.spentTodayUsd;
    for (const orderNotionalUsd of [250, 500]) {
      expect(evaluateStockGuardrails({ ...order, orderNotionalUsd }, { ...policy, spentTodayUsd }, registry).approved).toBe(true);
      spentTodayUsd += orderNotionalUsd;
    }
    expect(evaluateStockGuardrails({ ...order, orderNotionalUsd: 0.01 }, { ...policy, spentTodayUsd }, registry).violations)
      .toEqual(['DAILY_TURNOVER_CAP_EXCEEDED']);
  });

  it('allows a later leg when the rejected leg did not consume spend', () => {
    const plan = buildAgentRebalancePlan('$1,000 SNDKc 80%, NVDAc 20%', tokens, { nowMs, policy });
    expect(plan.allocations.map(({ verdict }) => verdict.approved)).toEqual([false, true]);
  });

  it.each([0, -1])('blocks non-positive notional %s', (orderNotionalUsd) => {
    expect(evaluateStockGuardrails({ ...order, orderNotionalUsd }, policy, registry).violations).toEqual(['DAILY_TURNOVER_CAP_EXCEEDED']);
  });

  it.each([[-1, true], [0, true], [1, false]])('checks session expiry offset of %s seconds', (secondsAfterExpiry, approved) => {
    const verdict = evaluateStockGuardrails(order, { ...policy, expiresAt: nowMs / 1000 - secondsAfterExpiry }, registry);
    expect(verdict.approved).toBe(approved);
    expect(verdict.violations).toEqual(approved ? [] : ['SESSION_EXPIRED']);
  });

  it.each([[3600, true], [3601, false]])('checks NAV age of %s seconds against a 1-hour limit', (age, approved) => {
    const asset = { ...sndk, navUpdatedAt: new Date(nowMs - age * 1000).toISOString() };
    const verdict = evaluateStockGuardrails({ ...order, asset }, { ...policy, maxNavStalenessSeconds: 3600 }, registry);
    expect(verdict.approved).toBe(approved);
    expect(verdict.violations).toEqual(approved ? [] : ['STALE_NAV_FEED']);
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type RpcRequest = { id: number; method: string; params: [string | { to: Address; from?: Address; data: Hex }, string?] };

function stubRpc(respond: (request: RpcRequest) => { result: unknown } | { error: { code: number; message: string; data?: Hex } }) {
  const fetch = vi.fn(async (_url: unknown, options?: RequestInit) => {
    const request = JSON.parse(String(options?.body)) as RpcRequest;
    return Response.json({ jsonrpc: '2.0', id: request.id, ...respond(request) });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('Transaction verification over a mocked Base RPC', () => {
  function mockTransaction(status: '0x1' | '0x0') {
    stubRpc(({ method }) => ({ result: method === 'eth_getTransactionByHash'
      ? { hash, from: agent, to: vault, input: appendBuilderAttribution('0x11223344') }
      : { transactionHash: hash, blockNumber: '0x4075b65', status, logs: [rebalance] } }));
  }

  it.each([['0x1', 'success'], ['0x0', 'reverted']] as const)('returns verified receipt status %s', async (rpcStatus, status) => {
    mockTransaction(rpcStatus);
    expect(await verifyBaseTransaction(hash, rpcUrl)).toMatchObject({
      ok: true, hash, chainId: 8453, status, blockNumber: '67591013', from: agent, to: vault,
      erc8021: { hasMagicTrailer: true, codes: ['bc_xqqwd4jb'] }, decodedEvents: [{ eventName: 'RebalanceExecuted' }],
      basescanUrl: `https://basescan.org/tx/${hash}`,
    });
  });

  it('serves both GET and POST with CORS and supports preflight', async () => {
    vi.stubEnv('BASE_RPC_URL', rpcUrl);
    mockTransaction('0x1');
    const get = await verifyGet(new Request(`${origin}/api/verify-tx?hash=${hash}`));
    const post = await verifyPost(new Request(`${origin}/api/verify-tx`, { method: 'POST', body: JSON.stringify({ hash }) }));
    expect([get.status, post.status, verifyOptions().status]).toEqual([200, 200, 204]);
    expect(get.headers.get('access-control-allow-origin')).toBe('*');
    expect(await get.json()).toEqual(await post.json());
  });

  it('returns 400 on an invalid hash or malformed JSON without making RPC calls', async () => {
    const fetch = stubRpc(() => ({ result: null }));
    const get = await verifyGet(new Request(`${origin}/api/verify-tx?hash=0x1234`));
    const post = await verifyPost(new Request(`${origin}/api/verify-tx`, { method: 'POST', body: '{' }));
    expect([get.status, post.status]).toEqual([400, 400]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('returns 404 when Base has no confirmed transaction for the hash', async () => {
    stubRpc(() => ({ result: null }));
    const response = await verifyGet(new Request(`${origin}/api/verify-tx?hash=${hash}`));
    expect(response.status).toBe(404);
  });
});

describe('Vault simulation over a mocked Base RPC', () => {
  const revertAbi = parseAbi([
    'error UsJurisdictionBlocked()', 'error MultiplierDriftExceeded()', 'error DailyCapExceeded()',
    'error AssetNotAllowlisted()', 'error StaleNavFeed()', 'error SessionInactiveOrExpired()',
  ]);
  const symbolInput = { symbol: 'SNDKc', notionalUsd: '100', beneficiary };
  function mockSimulation(errorName?: (typeof revertAbi)[number]['name']) {
    return stubRpc(({ method, params }) => {
      if (method === 'eth_blockNumber') return { result: '0x42' };
      const call = params[0];
      if (method !== 'eth_call' || typeof call === 'string') throw new Error('Unexpected RPC request');
      expect(params[1]).toBe('0x42');
      const selector = call.data.slice(0, 10);
      if (selector === toFunctionSelector('executeGuardedRebalance(address,address,uint256,uint256)')) {
        expect(call.from?.toLowerCase()).toBe(agent.toLowerCase());
        expect(call.to.toLowerCase()).toBe(vault.toLowerCase());
        expect(decodeErc8021Suffix(call.data).codes).toEqual(['bc_xqqwd4jb']);
        return errorName ? { error: { code: 3, message: 'execution reverted', data: encodeErrorResult({ abi: revertAbi, errorName }) } } : { result: '0x' };
      }
      const uint = (value: bigint) => ({ result: encodeAbiParameters([{ type: 'uint256' }], [value]) });
      if (selector === toFunctionSelector('allowedB20Assets(address)')) return uint(1n);
      if (selector === toFunctionSelector('usRestrictedAddress(address)')) return uint(0n);
      if (selector === toFunctionSelector('navFeeds(address)')) return { result: encodeAbiParameters([{ type: 'address' }], [sndk.navFeedAddress!]) };
      if (selector === toFunctionSelector('uiMultiplier()')) return uint(8n * 10n ** 18n);
      if (selector === toFunctionSelector('toUIAmount(uint256)')) return uint(BigInt(`0x${call.data.slice(10)}`) * 8n);
      if (selector === toFunctionSelector('latestRoundData()')) return { result: encodeAbiParameters(
        [{ type: 'uint80' }, { type: 'int256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint80' }],
        [1n, 20_000_000_000n, 1n, 2n, 1n],
      ) };
      throw new Error(`Unexpected selector ${selector}`);
    });
  }

  it('sizes USD using integer NAV math and executes the actual attributed calldata', async () => {
    mockSimulation();
    expect(await simulateBaseRebalance(parseSimulationInput(symbolInput), rpcUrl)).toMatchObject({
      ok: true, reverted: false, errorName: null, blockNumber: '66', liveMultiplier: '8', expectedMultiplier: '8',
      navPriceUsd: '200', rawTokens: '0.5', uiShareAmount: '4', allowedAsset: true, restrictedBeneficiary: false,
    });
  });

  it.each(revertAbi.map(({ name }) => name))('decodes %s from the RPC revert data', async (errorName) => {
    mockSimulation(errorName);
    const result = await simulateBaseRebalance(parseSimulationInput({
      beneficiary, assetAddress: sndk.contractAddress, rawAmount: '50000000', expectedMultiplierWad: '1000000000000000000',
    }), rpcUrl);
    expect(result).toMatchObject({ ok: false, reverted: true, errorName, expectedMultiplier: '1', builderCode: 'bc_xqqwd4jb' });
  });

  it('returns a decoded contract revert in a 200 response for naive sizing', async () => {
    vi.stubEnv('BASE_RPC_URL', rpcUrl);
    mockSimulation('MultiplierDriftExceeded');
    const response = await simulatePost(new Request(`${origin}/api/onchain-simulate`, {
      method: 'POST', body: JSON.stringify({ ...symbolInput, useNaiveMultiplier: true }),
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ reverted: true, errorName: 'MultiplierDriftExceeded', expectedMultiplier: '1' });
  });
});
