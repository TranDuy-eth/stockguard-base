import { createPublicClient, formatUnits, http, parseAbi } from 'viem';
import { base } from 'viem/chains';
import snapshot from '../../data/live-b20-snapshot.json';

export interface TokenizedStockRecord {
  contractAddress: `0x${string}`;
  symbol: string;
  name: string;
  decimals: number;
  iconUrl?: string;
  totalSupply: number;
  shareEquivalentSupply: number;
  multiplier: number;
  isin?: string;
  adgmIsin?: string;
  navPriceUsd: number | null;
  impliedSharePriceUsd: number | null;
  navUpdatedAt: string | null;
  navFeedAddress: `0x${string}` | null;
  pausedFeatures: string[];
  firstMintDate?: string;
  source: 'live-api+rpc' | 'live-api' | 'snapshot-fallback';
}

export interface MarketSnapshotResponse {
  source: 'live-api+rpc' | 'live-api' | 'snapshot-fallback';
  fetchedAt: string;
  baseChainId: number;
  baseBlockNumber: string;
  policyRegistryAddress: string;
  tokenFactoryAddress: string;
  totalLiveAssets: number;
  corporateActionAlertsCount: number;
  tokens: TokenizedStockRecord[];
}

const COINBASE_STOCKS_URL =
  'https://api.coinbase.com/v1/tokenized-stocks?page_size=200&include_zero_supply=false';
const COINBASE_NAVS_URL = 'https://api.coinbase.com/v1/tokenized-stocks/nav-feeds?page_size=200';
const BASE_RPC_URL = process.env.BASE_RPC_URL || 'https://mainnet.base.org';

const B20_ABI = parseAbi([
  'function uiMultiplier() view returns (uint256)',
  'function totalSupply() view returns (uint256)',
]);

const AGGREGATOR_ABI = parseAbi([
  'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
  'function decimals() view returns (uint8)',
]);

interface RawTokenInput {
  contract_address: string;
  symbol: string;
  name: string;
  decimals?: number;
  icon_url?: string;
  total_supply?: number;
  multiplier?: number;
  isin?: string;
  adgm_isin?: string;
  nav_price?: number | null;
  nav_price_updated_at?: string | null;
  nav_feed_address?: string | null;
  paused_features?: string[];
  first_mint_date?: string;
}

export function normalizeB20Token(
  raw: RawTokenInput,
  navFeedAddress: string | null,
  source: TokenizedStockRecord['source'],
): TokenizedStockRecord {
  const multiplier = typeof raw.multiplier === 'number' && raw.multiplier > 0 ? raw.multiplier : 1;
  const totalSupply = typeof raw.total_supply === 'number' && raw.total_supply >= 0 ? raw.total_supply : 0;
  const navPriceUsd =
    typeof raw.nav_price === 'number' && Number.isFinite(raw.nav_price) && raw.nav_price > 0
      ? raw.nav_price
      : null;

  return {
    contractAddress: raw.contract_address as `0x${string}`,
    symbol: raw.symbol,
    name: raw.name,
    decimals: raw.decimals ?? 8,
    iconUrl: raw.icon_url,
    totalSupply,
    shareEquivalentSupply: totalSupply * multiplier,
    multiplier,
    isin: raw.isin,
    adgmIsin: raw.adgm_isin,
    navPriceUsd,
    impliedSharePriceUsd: navPriceUsd !== null ? navPriceUsd / multiplier : null,
    navUpdatedAt: raw.nav_price_updated_at ?? null,
    navFeedAddress: (navFeedAddress || raw.nav_feed_address || null) as `0x${string}` | null,
    pausedFeatures: Array.isArray(raw.paused_features) ? raw.paused_features : [],
    firstMintDate: raw.first_mint_date,
    source,
  };
}

export async function getLiveBaseStocksMarket(limit = 30): Promise<MarketSnapshotResponse> {
  const defaultChain = snapshot.chains?.[0] || {
    policy_registry_address: '0x8453000000000000000000000000000000000002',
    token_factory_address: '0x4bA3E29E254F25E94E61C4c9d67b37027331534D',
  };

  try {
    const [stocksRes, navsRes] = await Promise.all([
      fetch(COINBASE_STOCKS_URL, { next: { revalidate: 30 } }),
      fetch(COINBASE_NAVS_URL, { next: { revalidate: 60 } }),
    ]);

    if (!stocksRes.ok || !navsRes.ok) {
      throw new Error(`Coinbase B20 API returned ${stocksRes.status}/${navsRes.status}`);
    }

    const stocksJson = (await stocksRes.json()) as { tokens?: RawTokenInput[] };
    const navsJson = (await navsRes.json()) as {
      nav_feeds?: Array<{ contract_address: string; nav_feed_address: string }>;
    };

    const feedMap = new Map(
      (navsJson.nav_feeds || []).map((f) => [f.contract_address.toLowerCase(), f.nav_feed_address]),
    );

    const normalized = (stocksJson.tokens || [])
      .map((t) =>
        normalizeB20Token(
          t,
          feedMap.get(t.contract_address.toLowerCase()) ?? null,
          'live-api',
        ),
      )
      .sort((a, b) => {
        const capA = a.totalSupply * (a.navPriceUsd ?? 0);
        const capB = b.totalSupply * (b.navPriceUsd ?? 0);
        return capB - capA;
      });

    let baseBlockNumber = snapshot.baseBlockNumber;
    let source: TokenizedStockRecord['source'] = 'live-api';

    try {
      const client = createPublicClient({ chain: base, transport: http(BASE_RPC_URL) });
      const block = await client.getBlockNumber();
      baseBlockNumber = block.toString();

      // Hydrate top 6 equities directly from Base Mainnet B20 + Chainlink contracts
      await Promise.all(
        normalized.slice(0, 6).map(async (item) => {
          try {
            const multWad = await client.readContract({
              address: item.contractAddress,
              abi: B20_ABI,
              functionName: 'uiMultiplier',
            });
            item.multiplier = Number(formatUnits(multWad, 18));
            item.shareEquivalentSupply = item.totalSupply * item.multiplier;

            if (item.navFeedAddress) {
              const [roundData, dec] = await Promise.all([
                client.readContract({
                  address: item.navFeedAddress,
                  abi: AGGREGATOR_ABI,
                  functionName: 'latestRoundData',
                }),
                client.readContract({
                  address: item.navFeedAddress,
                  abi: AGGREGATOR_ABI,
                  functionName: 'decimals',
                }),
              ]);
              const liveNav = Number(formatUnits(roundData[1], Number(dec)));
              if (liveNav > 0) {
                item.navPriceUsd = liveNav;
                item.impliedSharePriceUsd = liveNav / item.multiplier;
                item.navUpdatedAt = new Date(Number(roundData[3]) * 1000).toISOString();
              }
            }
            item.source = 'live-api+rpc';
          } catch {
            // Keep API reading if individual RPC call fails
          }
        }),
      );
      source = 'live-api+rpc';
    } catch {
      // Base RPC fallback to live API readings
    }

    const alertsCount = normalized.filter((t) => Math.abs(t.multiplier - 1) > 1e-6).length;

    return {
      source,
      fetchedAt: new Date().toISOString(),
      baseChainId: 8453,
      baseBlockNumber,
      policyRegistryAddress: defaultChain.policy_registry_address,
      tokenFactoryAddress: defaultChain.token_factory_address,
      totalLiveAssets: normalized.length,
      corporateActionAlertsCount: alertsCount,
      tokens: normalized.slice(0, limit),
    };
  } catch {
    const fallbackTokens = (snapshot.tokens as RawTokenInput[])
      .map((t) => normalizeB20Token(t, t.nav_feed_address ?? null, 'snapshot-fallback'))
      .slice(0, limit);

    return {
      source: 'snapshot-fallback',
      fetchedAt: snapshot.capturedAt,
      baseChainId: 8453,
      baseBlockNumber: snapshot.baseBlockNumber,
      policyRegistryAddress: defaultChain.policy_registry_address,
      tokenFactoryAddress: defaultChain.token_factory_address,
      totalLiveAssets: snapshot.tokens.length,
      corporateActionAlertsCount: fallbackTokens.filter((t) => Math.abs(t.multiplier - 1) > 1e-6).length,
      tokens: fallbackTokens,
    };
  }
}

export function getSnapshotTokens(): TokenizedStockRecord[] {
  return (snapshot.tokens as RawTokenInput[]).map((t) =>
    normalizeB20Token(t, t.nav_feed_address ?? null, 'snapshot-fallback'),
  );
}
