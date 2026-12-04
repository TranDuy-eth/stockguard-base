import { NextResponse } from 'next/server';
import { decodeErc8021Suffix } from '@/lib/erc8021';

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { calldata?: string };
    if (!body.calldata || typeof body.calldata !== 'string') {
      return NextResponse.json({ error: 'calldata string is required' }, { status: 400 });
    }
    return NextResponse.json(decodeErc8021Suffix(body.calldata));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Decode failed' },
      { status: 400 },
    );
  }
}
