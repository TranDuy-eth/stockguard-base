import { NextResponse } from 'next/server';
import {
  handleStockGuardMcpRequest,
  STOCKGUARD_MCP_INFO,
  STOCKGUARD_MCP_TOOLS,
  type JsonRpcRequest,
} from '@/lib/mcpServer';

export const dynamic = 'force-dynamic';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id',
  'Cache-Control': 'no-store',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET() {
  return NextResponse.json(
    { ...STOCKGUARD_MCP_INFO, transport: 'streamable-http', tools: STOCKGUARD_MCP_TOOLS },
    { headers: CORS_HEADERS },
  );
}

export async function POST(request: Request) {
  let payload: JsonRpcRequest | JsonRpcRequest[];
  try {
    payload = (await request.json()) as JsonRpcRequest | JsonRpcRequest[];
  } catch {
    return NextResponse.json(
      { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
      { status: 400, headers: CORS_HEADERS },
    );
  }

  if (Array.isArray(payload)) {
    if (payload.length === 0 || payload.length > 20) {
      return NextResponse.json(
        { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Batch must contain 1 to 20 requests' } },
        { status: 400, headers: CORS_HEADERS },
      );
    }
    const responses = await Promise.all(payload.map((item) => handleStockGuardMcpRequest(item)));
    return NextResponse.json(responses, { headers: CORS_HEADERS });
  }

  const rpcResponse = await handleStockGuardMcpRequest(payload);
  return NextResponse.json(rpcResponse, { headers: CORS_HEADERS });
}
