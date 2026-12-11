import { createPublicClient, fallback, http, parseAbi } from 'viem';
import { base } from 'viem/chains';
import proofs from '../../data/base-mainnet-proofs.json';

export function createBasePublicClient(rpcUrl?: string) {
  const transport = rpcUrl
    ? http(rpcUrl, { timeout: 7000, retryCount: 0 })
    : fallback([
        http('https://base-rpc.publicnode.com', { timeout: 6000, retryCount: 0 }),
        http('https://mainnet.base.org', { timeout: 6000, retryCount: 0 }),
        http('https://base.drpc.org', { timeout: 6000, retryCount: 0 }),
      ]);
  return createPublicClient({ chain: base, transport, batch: { multicall: true } });
}

export const ERC8004_REGISTRY = '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432';

export interface LiveVaultState {
  reachable: boolean;
  owner: string | null;
  policy: {
    active: boolean;
    dailyUsdCap: number;
    spentTodayUsd: number;
    maxStalenessSeconds: number;
    maxMultiplierDriftBps: number;
    expiresAt: number;
  } | null;
  error?: string;
}

const vaultAbi = parseAbi([
  'function owner() view returns (address)',
  'function agentPolicies(address) view returns (bool active, uint256 dailyUsdCap, uint256 spentTodayUsd, uint256 windowStart, uint256 maxStalenessSeconds, uint256 maxMultiplierDriftBps, uint64 expiresAt)',
]);

export function getRecordedProofs() {
  return proofs;
}

export function proofLinks() {
  const vault = proofs.vault;
  const agentId = proofs.erc8004.agentId;
  return {
    basescanContractUrl: `https://basescan.org/address/${vault}#code`,
    blockscoutVerifiedUrl: `https://base.blockscout.com/address/${vault}?tab=contract`,
    sourcifyUrl: proofs.verification.sourcify.url,
    erc8004ScanUrl: `https://www.8004scan.io/agents/base/${agentId}`,
    registryUrl: `https://basescan.org/address/${ERC8004_REGISTRY}`,
  };
}

export async function readLiveVaultState(): Promise<LiveVaultState> {
  try {
    const client = createBasePublicClient();
    const vault = proofs.vault as `0x${string}`;
    const [owner, p] = await Promise.all([
      client.readContract({ address: vault, abi: vaultAbi, functionName: 'owner' }),
      client.readContract({
        address: vault,
        abi: vaultAbi,
        functionName: 'agentPolicies',
        args: [proofs.agentWallet as `0x${string}`],
      }),
    ]);
    return {
      reachable: true,
      owner,
      policy: {
        active: p[0],
        dailyUsdCap: Number(p[1]) / 1e8,
        spentTodayUsd: Number(p[2]) / 1e8,
        maxStalenessSeconds: Number(p[4]),
        maxMultiplierDriftBps: Number(p[5]),
        expiresAt: Number(p[6]),
      },
    };
  } catch (e) {
    return { reachable: false, owner: null, policy: null, error: e instanceof Error ? e.message.slice(0, 160) : 'rpc error' };
  }
}
