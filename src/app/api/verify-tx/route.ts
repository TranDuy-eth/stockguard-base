import { NextResponse } from 'next/server';
import { TransactionNotFoundError, TransactionReceiptNotFoundError } from 'viem';
import { isValidTxHash, verifyBaseTransaction } from '@/lib/txVerifier';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
};

async function verify(hash: unknown) {
  if (typeof hash !== 'string' || !isValidTxHash(hash)) {
    return NextResponse.json({ ok: false, error: 'Enter a 32-byte transaction hash.' }, { status: 400, headers });
  }

  try {
    return NextResponse.json(await verifyBaseTransaction(hash, process.env.BASE_RPC_URL || undefined), { headers });
  } catch (error) {
    if (error instanceof TransactionNotFoundError || error instanceof TransactionReceiptNotFoundError) {
      return NextResponse.json(
        { ok: false, error: 'Base Mainnet has no confirmed receipt for this hash yet.' },
        { status: 404, headers },
      );
    }
    return NextResponse.json({ ok: false, error: 'Base RPC is unavailable. Try again shortly.' }, { status: 502, headers });
  }
}

export function GET(request: Request) {
  return verify(new URL(request.url).searchParams.get('hash'));
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  return verify(body?.hash);
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers });
}
