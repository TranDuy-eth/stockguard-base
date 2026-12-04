import { NextResponse } from 'next/server';
import { buildAgentRebalancePlan } from '@/lib/portfolioAgent';
import { getLiveBaseStocksMarket } from '@/lib/tokenizedStocks';
import type { GuardrailPolicyConfig } from '@/lib/guardrails';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      mandateText?: string;
      budgetUsd?: number;
      beneficiaryAddress?: `0x${string}`;
      policy?: Partial<GuardrailPolicyConfig>;
    };

    const mandateText =
      body.mandateText?.trim() ||
      'Allocate $1,200 across NVDAc 40%, ANTc 30%, SPCXc 20%, SNDKc 10% with ERC-8056 multiplier guardrails';

    const market = await getLiveBaseStocksMarket(100);
    const plan = buildAgentRebalancePlan(mandateText, market.tokens, {
      budgetUsd: body.budgetUsd,
      beneficiaryAddress: body.beneficiaryAddress,
      policy: body.policy,
    });

    return NextResponse.json({
      baseBlockNumber: market.baseBlockNumber,
      marketSource: market.source,
      plan,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Invalid rebalance request' },
      { status: 400 },
    );
  }
}
