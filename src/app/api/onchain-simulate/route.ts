import { NextResponse } from 'next/server';
import {
  SimulationInputError,
  SimulationSizingError,
  parseSimulationInput,
  simulateBaseRebalance,
} from '@/lib/onchainSimulation';

export async function POST(request: Request) {
  try {
    const input = parseSimulationInput(await request.json().catch(() => null));
    return NextResponse.json(await simulateBaseRebalance(input, process.env.BASE_RPC_URL || undefined));
  } catch (error) {
    if (error instanceof SimulationInputError || error instanceof SimulationSizingError) {
      return NextResponse.json({ ok: false, error: error.message }, {
        status: error instanceof SimulationInputError ? 400 : 422,
      });
    }
    return NextResponse.json({ ok: false, error: 'Base RPC could not complete the simulation. Try again shortly.' }, { status: 502 });
  }
}
