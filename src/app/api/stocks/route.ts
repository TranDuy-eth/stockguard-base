import { NextResponse } from 'next/server';
import { getLiveBaseStocksMarket } from '@/lib/tokenizedStocks';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const limitParam = Number(searchParams.get('limit') || '30');
  const limit = Number.isFinite(limitParam) && limitParam > 0 && limitParam <= 200 ? limitParam : 30;
  const data = await getLiveBaseStocksMarket(limit);
  return NextResponse.json(data);
}
