import fs from 'node:fs';
import path from 'node:path';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createPublicClient, http, parseAbi } from 'viem';
import { base } from 'viem/chains';

const root = process.cwd();
fs.mkdirSync(path.join(root, 'data'), { recursive: true });
fs.mkdirSync(path.join(root, 'src', 'constants'), { recursive: true });

// Reuse existing .env.local key if present, otherwise generate a dedicated StockGuard Base Agent address
const envPath = path.join(root, '.env.local');
let pk;
if (fs.existsSync(envPath)) {
  const m = fs.readFileSync(envPath, 'utf8').match(/AGENT_PRIVATE_KEY=(0x[a-fA-F0-9]{64})/);
  if (m) pk = m[1];
}
if (!pk) {
  pk = generatePrivateKey();
  fs.writeFileSync(envPath, `AGENT_PRIVATE_KEY=${pk}\n`);
}
const account = privateKeyToAccount(pk);

// 1. Register real Base Agent Builder Code via official api.base.dev
const res = await fetch('https://api.base.dev/v1/agents/builder-codes', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ walletAddress: account.address }),
});
const rawText = await res.text();
console.log('BASE BUILDER CODE API:', res.status, rawText);
let bcJson;
try { bcJson = JSON.parse(rawText); } catch { throw new Error('Invalid JSON from api.base.dev: ' + rawText); }
if (!bcJson.builderCode) throw new Error('No builderCode returned: ' + rawText);

const record = {
  builderCode: bcJson.builderCode,
  walletAddress: bcJson.walletAddress || account.address,
  registeredAt: new Date().toISOString(),
  endpoint: 'https://api.base.dev/v1/agents/builder-codes',
};
fs.writeFileSync(path.join(root, 'data', 'base-builder-code.json'), JSON.stringify(record, null, 2));
fs.writeFileSync(
  path.join(root, 'src', 'constants', 'builderCode.ts'),
  `export const BASE_AGENT_WALLET = '${record.walletAddress}' as const;\nexport const BASE_BUILDER_CODE = '${record.builderCode}' as const;\n`,
);

// 2. Capture live Coinbase Tokenized Stocks + NAV feeds + Chains + Onchain Base Mainnet RPC readings
const [stocksRes, navsRes, chainsRes] = await Promise.all([
  fetch('https://api.coinbase.com/v1/tokenized-stocks?page_size=200&include_zero_supply=false').then(r => r.json()),
  fetch('https://api.coinbase.com/v1/tokenized-stocks/nav-feeds?page_size=200').then(r => r.json()),
  fetch('https://api.coinbase.com/v1/tokenized-stocks/chains').then(r => r.json()),
]);

const feedMap = new Map((navsRes.nav_feeds || []).map(f => [f.contract_address.toLowerCase(), f.nav_feed_address]));
const tokens = (stocksRes.tokens || [])
  .map(t => ({ ...t, nav_feed_address: feedMap.get(t.contract_address.toLowerCase()) || null }))
  .sort((a, b) => (b.total_supply * (b.nav_price || 0)) - (a.total_supply * (a.nav_price || 0)));

const client = createPublicClient({ chain: base, transport: http('https://mainnet.base.org') });
const blockNumber = await client.getBlockNumber();

const b20Abi = parseAbi([
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
  'function uiMultiplier() view returns (uint256)',
  'function multiplier() view returns (uint256)',
]);
const aggAbi = parseAbi([
  'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
  'function decimals() view returns (uint8)',
]);

const onchainSamples = [];
for (const t of tokens.slice(0, 10)) {
  try {
    const [sym, dec, sup, mult] = await Promise.all([
      client.readContract({ address: t.contract_address, abi: b20Abi, functionName: 'symbol' }),
      client.readContract({ address: t.contract_address, abi: b20Abi, functionName: 'decimals' }),
      client.readContract({ address: t.contract_address, abi: b20Abi, functionName: 'totalSupply' }),
      client.readContract({ address: t.contract_address, abi: b20Abi, functionName: 'uiMultiplier' }).catch(() => null),
    ]);
    let feed = null;
    if (t.nav_feed_address) {
      const [rd, fdec] = await Promise.all([
        client.readContract({ address: t.nav_feed_address, abi: aggAbi, functionName: 'latestRoundData' }).catch(() => null),
        client.readContract({ address: t.nav_feed_address, abi: aggAbi, functionName: 'decimals' }).catch(() => 8),
      ]);
      if (rd) feed = { answer: rd[1].toString(), updatedAt: Number(rd[3]), decimals: Number(fdec) };
    }
    onchainSamples.push({ sym, dec: Number(dec), sup: sup.toString(), uiMultiplierWad: mult ? mult.toString() : null, feed, apiMult: t.multiplier, apiNav: t.nav_price });
  } catch (e) {
    onchainSamples.push({ sym: t.symbol, err: e.message });
  }
}

console.log('BASE BLOCK:', blockNumber.toString());
console.log('ONCHAIN SAMPLES:', JSON.stringify(onchainSamples.slice(0, 8), null, 2));

fs.writeFileSync(
  path.join(root, 'data', 'live-b20-snapshot.json'),
  JSON.stringify({
    capturedAt: new Date().toISOString(),
    baseBlockNumber: blockNumber.toString(),
    chains: chainsRes.chains || [],
    tokens,
    onchainSamples,
  }, null, 2),
);
console.log('Saved snapshot with', tokens.length, 'tokens.');
