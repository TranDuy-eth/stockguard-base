import {
  BaseError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  ExecutionRevertedError,
  RpcRequestError,
  createPublicClient,
  decodeErrorResult,
  encodeFunctionData,
  formatUnits,
  getAddress,
  http,
  isAddress,
  maxUint256,
  parseAbi,
  parseUnits,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { base } from 'viem/chains';
import { BASE_AGENT_WALLET, BASE_BUILDER_CODE } from '@/constants/builderCode';
import { appendBuilderAttribution } from './erc8021';
import { getRecordedProofs } from './onchainProofs';
import { getSnapshotTokens } from './tokenizedStocks';

const VAULT_ABI = parseAbi([
  'function executeGuardedRebalance(address beneficiary, address b20Asset, uint256 rawAmount, uint256 expectedUiMultiplierWad)',
  'function allowedB20Assets(address) view returns (bool)',
  'function navFeeds(address) view returns (address)',
  'function usRestrictedAddress(address) view returns (bool)',
  'error NotOwner()',
  'error SessionInactiveOrExpired()',
  'error UsJurisdictionBlocked()',
  'error AssetNotAllowlisted()',
  'error StaleNavFeed()',
  'error MultiplierDriftExceeded()',
  'error DailyCapExceeded()',
]);
const B20_ABI = parseAbi([
  'function uiMultiplier() view returns (uint256)',
  'function toUIAmount(uint256 rawAmount) view returns (uint256)',
]);
const NAV_ABI = parseAbi([
  'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
]);

export class SimulationInputError extends Error {}
export class SimulationSizingError extends Error {}

type SimulationInput = { beneficiary: Address; caller: Address; assetAddress: Address } & (
  | { rawAmount: bigint; expectedMultiplierWad: bigint }
  | { notionalUsdE8: bigint; useNaiveMultiplier: boolean }
);

function readAddress(value: unknown, field: string): Address {
  if (typeof value !== 'string' || !isAddress(value, { strict: false })) {
    throw new SimulationInputError(`${field} must be a 20-byte Base address.`);
  }
  return getAddress(value);
}

function readUint(value: unknown, field: string): bigint {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === 'string' && /^[0-9]{1,78}$/.test(value) && BigInt(value) <= maxUint256) return BigInt(value);
  throw new SimulationInputError(`${field} must be a uint256 decimal string or a safe integer.`);
}

export function parseSimulationInput(body: unknown): SimulationInput {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new SimulationInputError('Send a JSON object with the beneficiary and simulation inputs.');
  }
  const input = body as Record<string, unknown>;
  const beneficiary = readAddress(input.beneficiary, 'beneficiary');
  const caller = input.caller === undefined ? BASE_AGENT_WALLET : readAddress(input.caller, 'caller');

  if (input.symbol === undefined) {
    return {
      beneficiary,
      caller,
      assetAddress: readAddress(input.assetAddress, 'assetAddress'),
      rawAmount: readUint(input.rawAmount, 'rawAmount'),
      expectedMultiplierWad: readUint(input.expectedMultiplierWad, 'expectedMultiplierWad'),
    };
  }

  const symbol = typeof input.symbol === 'string' ? input.symbol.trim().toLowerCase() : '';
  const asset = getSnapshotTokens().find((token) => token.symbol.toLowerCase() === symbol);
  if (!asset) throw new SimulationInputError('Choose a known B20 symbol or provide an assetAddress and raw amounts.');
  const { notionalUsd, useNaiveMultiplier } = input;
  const notional = typeof notionalUsd === 'number' && Number(notionalUsd.toFixed(8)) === notionalUsd
    ? notionalUsd.toFixed(8)
    : notionalUsd;
  if (typeof notional !== 'string' || !/^\d{1,69}(?:\.\d{1,8})?$/.test(notional) || Number(notional) <= 0) {
    throw new SimulationInputError('notionalUsd must be positive with up to eight decimal places.');
  }
  if (useNaiveMultiplier !== undefined && typeof useNaiveMultiplier !== 'boolean') {
    throw new SimulationInputError('useNaiveMultiplier must be a boolean.');
  }
  return {
    beneficiary,
    caller,
    assetAddress: asset.contractAddress,
    notionalUsdE8: parseUnits(notional, 8),
    useNaiveMultiplier: useNaiveMultiplier ?? false,
  };
}

function optionalAssetRead<T>(operation: Promise<T>): Promise<T | null> {
  return operation.catch((error: unknown) => {
    if (error instanceof BaseError && error.walk((cause) =>
      cause instanceof ContractFunctionZeroDataError || cause instanceof ContractFunctionRevertedError,
    )) return null;
    throw error;
  });
}

function decodeCallRevert(error: unknown): { errorName: string } | null {
  if (!(error instanceof BaseError)) return null;
  const rpcError = error.walk((cause) => cause instanceof RpcRequestError);
  if (rpcError instanceof RpcRequestError) {
    const encoded = rpcError.data as Hex | { data?: Hex } | undefined;
    const data = typeof encoded === 'object' ? encoded?.data : encoded;
    if (data) {
      try {
        return { errorName: decodeErrorResult({ abi: VAULT_ABI, data }).errorName };
      } catch {
        // An unfamiliar selector can still be an execution revert.
      }
    }
  }
  return error.walk((cause) => cause instanceof ExecutionRevertedError)
    ? { errorName: 'UnknownRevert' }
    : null;
}

export async function simulateBaseRebalance(input: SimulationInput, rpcUrl = 'https://mainnet.base.org') {
  const client = createPublicClient({ chain: base, transport: http(rpcUrl, { timeout: 7000, retryCount: 0 }) });
  const vault = getRecordedProofs().vault as Address;
  const { assetAddress, beneficiary, caller } = input;
  const blockNumber = await client.getBlockNumber({ cacheTime: 0 });
  const vaultRead = { address: vault, abi: VAULT_ABI, blockNumber } as const;
  const assetRead = { address: assetAddress, abi: B20_ABI, blockNumber } as const;
  const [allowedAsset, restrictedBeneficiary, feed, multiplier] = await Promise.all([
    client.readContract({ ...vaultRead, functionName: 'allowedB20Assets', args: [assetAddress] }),
    client.readContract({ ...vaultRead, functionName: 'usRestrictedAddress', args: [beneficiary] }),
    client.readContract({ ...vaultRead, functionName: 'navFeeds', args: [assetAddress] }),
    optionalAssetRead(client.readContract({ ...assetRead, functionName: 'uiMultiplier' })),
  ]);
  const nav = feed === zeroAddress ? null : await optionalAssetRead(client.readContract({
    address: feed, abi: NAV_ABI, functionName: 'latestRoundData', blockNumber,
  }));
  const navAnswer = nav?.[1] ?? null;

  let rawAmount: bigint;
  let expectedMultiplierWad: bigint;
  if ('rawAmount' in input) {
    ({ rawAmount, expectedMultiplierWad } = input);
  } else {
    if (multiplier === null || navAnswer === null || navAnswer <= 0n) {
      throw new SimulationSizingError('Live NAV or multiplier is unavailable for USD sizing. Submit raw amounts to test the vault call.');
    }
    rawAmount = (input.notionalUsdE8 * 100_000_000n) / navAnswer;
    if (rawAmount === 0n || rawAmount > maxUint256) {
      throw new SimulationSizingError('The USD notional is outside the range of raw tokens at the live NAV.');
    }
    expectedMultiplierWad = input.useNaiveMultiplier ? 10n ** 18n : multiplier;
  }

  const preparedCalldataWithErc8021 = appendBuilderAttribution(encodeFunctionData({
    abi: VAULT_ABI,
    functionName: 'executeGuardedRebalance',
    args: [beneficiary, assetAddress, rawAmount, expectedMultiplierWad],
  }));
  const [uiShares, revert] = await Promise.all([
    optionalAssetRead(client.readContract({ ...assetRead, functionName: 'toUIAmount', args: [rawAmount] })),
    client.call({ account: caller, to: vault, data: preparedCalldataWithErc8021, blockNumber }).then(() => null).catch((error: unknown) => {
      const decoded = decodeCallRevert(error);
      if (!decoded) throw error;
      return decoded;
    }),
  ]);

  return {
    ok: revert === null,
    reverted: revert !== null,
    errorName: revert?.errorName ?? null,
    liveMultiplier: multiplier === null ? null : formatUnits(multiplier, 18),
    expectedMultiplier: formatUnits(expectedMultiplierWad, 18),
    rawTokens: formatUnits(rawAmount, 8),
    uiShareAmount: uiShares === null ? null : formatUnits(uiShares, 8),
    navPriceUsd: navAnswer === null ? null : formatUnits(navAnswer, 8),
    navUpdatedAt: nav?.[3].toString() ?? null,
    allowedAsset,
    restrictedBeneficiary,
    blockNumber: blockNumber.toString(),
    assetAddress,
    beneficiary,
    caller,
    vault,
    preparedCalldataWithErc8021,
    builderCode: BASE_BUILDER_CODE,
  };
}

export type OnchainSimulation = Awaited<ReturnType<typeof simulateBaseRebalance>>;
