import {
  createPublicClient,
  decodeEventLog,
  formatUnits,
  http,
  parseAbi,
  type Hex,
  type Log,
} from 'viem';
import { base } from 'viem/chains';
import { decodeErc8021Suffix } from './erc8021';
import { ERC8004_REGISTRY, getRecordedProofs } from './onchainProofs';

export const VAULT_EVENT_ABI = parseAbi([
  'event PolicyGranted(address indexed agent, uint256 dailyUsdCap, uint64 expiresAt)',
  'event PolicyRevoked(address indexed agent)',
  'event B20AssetConfigured(address indexed asset, address indexed navFeed, bool allowed)',
  'event RebalanceExecuted(address indexed agent, address indexed b20Asset, uint256 rawAmount, uint256 uiShareAmount, uint256 navPriceUsdE8)',
]);

export const ERC8004_TRANSFER_ABI = parseAbi([
  'event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)',
]);

export interface DecodedProofEvent {
  address: string;
  source: 'StockGuardPolicyVault' | 'ERC-8004';
  eventName: string;
  args: Record<string, string | boolean>;
}

export function isValidTxHash(hash: string): hash is Hex {
  return /^0x[0-9a-fA-F]{64}$/.test(hash) && hash.length === 66;
}

export function decodeVaultAndRegistryLogs(
  logs: ReadonlyArray<Pick<Log, 'address' | 'topics' | 'data'>>,
): DecodedProofEvent[] {
  const vault = getRecordedProofs().vault.toLowerCase();
  const registry = ERC8004_REGISTRY.toLowerCase();
  const events: DecodedProofEvent[] = [];

  for (const { address, topics, data } of logs) {
    const emitter = address.toLowerCase();
    if (emitter !== vault && emitter !== registry) continue;

    try {
      const abi = emitter === vault ? VAULT_EVENT_ABI : ERC8004_TRANSFER_ABI;
      const { eventName, args } = decodeEventLog({ abi, topics, data });
      const inputs = abi.find(({ name }) => name === eventName)!.inputs;
      const indexedCount = inputs.filter((input) => 'indexed' in input && input.indexed).length;
      if (topics.length !== indexedCount + 1 || topics.some((topic) => !isValidTxHash(topic))) continue;
      if (data.length !== 2 + 64 * (inputs.length - indexedCount) || !/^0x[0-9a-fA-F]*$/.test(data)) continue;
      const serializedArgs = Object.fromEntries(
        Object.entries(args).map(([key, value]) => [key, typeof value === 'bigint' ? value.toString() : value]),
      );
      if (eventName === 'RebalanceExecuted') {
        serializedArgs.rawTokens = formatUnits(args.rawAmount, 8);
        serializedArgs.uiShares = formatUnits(args.uiShareAmount, 8);
        serializedArgs.navUsd = formatUnits(args.navPriceUsdE8, 8);
      }
      events.push({ address, source: emitter === vault ? 'StockGuardPolicyVault' : 'ERC-8004', eventName, args: serializedArgs });
    } catch {
      // Other events and malformed logs have no decoded entry.
    }
  }
  return events;
}

export async function verifyBaseTransaction(hash: string, rpcUrl = 'https://mainnet.base.org') {
  if (!isValidTxHash(hash)) throw new Error('Enter a 32-byte transaction hash.');
  const client = createPublicClient({ chain: base, transport: http(rpcUrl, { timeout: 7000, retryCount: 0 }) });
  const [tx, receipt] = await Promise.all([
    client.getTransaction({ hash }),
    client.getTransactionReceipt({ hash }),
  ]);
  const { hasMagicTrailer, codes } = decodeErc8021Suffix(tx.input);
  return {
    ok: true,
    hash,
    chainId: base.id,
    status: receipt.status,
    blockNumber: receipt.blockNumber.toString(),
    from: tx.from,
    to: tx.to,
    erc8021: { hasMagicTrailer, codes },
    decodedEvents: decodeVaultAndRegistryLogs(receipt.logs),
    basescanUrl: `https://basescan.org/tx/${hash}`,
  };
}

export type VerifiedBaseTransaction = Awaited<ReturnType<typeof verifyBaseTransaction>>;
