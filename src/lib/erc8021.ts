import { Attribution } from 'ox/erc8021';
import { BASE_BUILDER_CODE } from '@/constants/builderCode';

export const ERC8021_MAGIC_HEX = '80218021802180218021802180218021';

export interface Erc8021DecodeResult {
  hasMagicTrailer: boolean;
  schemaId: number | null;
  codesLengthBytes: number;
  codes: string[];
  rawSuffixHex: `0x${string}` | null;
  strippedCalldata: `0x${string}`;
}

export function getBaseDataSuffix(codes: string[] = [BASE_BUILDER_CODE]): `0x${string}` {
  const cleanCodes = codes.map((c) => c.trim()).filter(Boolean);
  if (cleanCodes.length === 0) {
    throw new Error('At least one ERC-8021 builder code is required');
  }
  return Attribution.toDataSuffix({
    codes: cleanCodes as [string, ...string[]],
  });
}

export function appendBuilderAttribution(
  calldata: `0x${string}`,
  codes: string[] = [BASE_BUILDER_CODE],
): `0x${string}` {
  if (!calldata.startsWith('0x') || calldata.length < 10 || calldata.length % 2 !== 0) {
    throw new Error('Calldata must be a valid even-length hex string including 4-byte selector');
  }
  const existing = decodeErc8021Suffix(calldata);
  if (existing.hasMagicTrailer && existing.codes.length > 0) {
    return calldata;
  }
  const suffix = getBaseDataSuffix(codes);
  return `${calldata}${suffix.slice(2)}` as `0x${string}`;
}

/**
 * Decodes trailing ERC-8021 schema-0 builder code attribution bytes from EVM calldata.
 * Layout: <baseCalldata><asciiCodes><1-byte len><1-byte schemaId=0x00><16-byte 0x8021...8021>
 */
export function decodeErc8021Suffix(calldata: string): Erc8021DecodeResult {
  const normalized = calldata.trim().toLowerCase();
  if (!normalized.startsWith('0x') || normalized.length % 2 !== 0) {
    return {
      hasMagicTrailer: false,
      schemaId: null,
      codesLengthBytes: 0,
      codes: [],
      rawSuffixHex: null,
      strippedCalldata: (normalized.startsWith('0x') ? normalized : `0x${normalized}`) as `0x${string}`,
    };
  }

  const hex = normalized.slice(2);
  // Minimum suffix: 1 byte len + 1 byte schema + 16 bytes magic = 18 bytes = 36 hex chars
  if (hex.length < 36 || !hex.endsWith(ERC8021_MAGIC_HEX)) {
    return {
      hasMagicTrailer: false,
      schemaId: null,
      codesLengthBytes: 0,
      codes: [],
      rawSuffixHex: null,
      strippedCalldata: `0x${hex}`,
    };
  }

  const withoutMagic = hex.slice(0, hex.length - ERC8021_MAGIC_HEX.length);
  const schemaId = Number.parseInt(withoutMagic.slice(-2), 16);
  const lenBytes = Number.parseInt(withoutMagic.slice(-4, -2), 16);

  if (schemaId !== 0 || Number.isNaN(lenBytes) || lenBytes <= 0) {
    return {
      hasMagicTrailer: true,
      schemaId: Number.isNaN(schemaId) ? null : schemaId,
      codesLengthBytes: 0,
      codes: [],
      rawSuffixHex: null,
      strippedCalldata: `0x${hex}`,
    };
  }

  const codesHexLen = lenBytes * 2;
  const headerAndCodesStart = withoutMagic.length - 4 - codesHexLen;
  if (headerAndCodesStart < 0) {
    return {
      hasMagicTrailer: true,
      schemaId,
      codesLengthBytes: 0,
      codes: [],
      rawSuffixHex: null,
      strippedCalldata: `0x${hex}`,
    };
  }

  const codesHex = withoutMagic.slice(headerAndCodesStart, withoutMagic.length - 4);
  const rawCodes = Buffer.from(codesHex, 'hex').toString('utf8');
  const codes = rawCodes
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const rawSuffixHex = `0x${hex.slice(headerAndCodesStart)}` as `0x${string}`;
  const strippedCalldata = `0x${hex.slice(0, headerAndCodesStart)}` as `0x${string}`;

  return {
    hasMagicTrailer: true,
    schemaId,
    codesLengthBytes: lenBytes,
    codes,
    rawSuffixHex,
    strippedCalldata,
  };
}
