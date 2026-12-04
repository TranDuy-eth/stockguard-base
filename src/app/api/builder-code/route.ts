import { NextResponse } from 'next/server';
import { BASE_AGENT_WALLET, BASE_BUILDER_CODE } from '@/constants/builderCode';
import { decodeErc8021Suffix, getBaseDataSuffix } from '@/lib/erc8021';
import builderProof from '../../../../data/base-builder-code.json';

export async function GET() {
  const dataSuffix = getBaseDataSuffix([BASE_BUILDER_CODE]);
  const sampleCalldata = `0x095ea7b30000000000000000000000000000000000000000000000000000000000000001${dataSuffix.slice(2)}`;
  return NextResponse.json({
    builderCode: BASE_BUILDER_CODE,
    agentWallet: BASE_AGENT_WALLET,
    registeredAt: builderProof.registeredAt,
    registryEndpoint: builderProof.endpoint,
    dataSuffix,
    sampleAttributedCalldata: sampleCalldata,
    decodedSample: decodeErc8021Suffix(sampleCalldata),
  });
}
