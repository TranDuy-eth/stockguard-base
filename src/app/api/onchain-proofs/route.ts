import { NextResponse } from 'next/server';
import { getRecordedProofs, proofLinks, readLiveVaultState } from '@/lib/onchainProofs';

export const dynamic = 'force-dynamic';

export async function GET() {
  const live = await readLiveVaultState();
  return NextResponse.json(
    {
      network: 'Base Mainnet',
      scope:
        'Non-custodial on-chain policy and daily spend-cap attestation vault. It reads live Coinbase B20 (ERC-8056) uiMultiplier() and Chainlink NAV feeds on Base; it does not custody tokenized equities.',
      recorded: getRecordedProofs(),
      links: proofLinks(),
      liveVaultState: live,
    },
    { headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=30' } },
  );
}
