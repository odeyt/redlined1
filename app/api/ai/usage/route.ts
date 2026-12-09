export const dynamic = 'force-dynamic';
// GET /api/ai/usage — the AI usage meter: this month's spend against the cap.
// Owner/manager of an internal D1 shop with `ai_translation` or `ai_dvi` on.
// Read-only. The total is every feature this month, so both share one cap.

import { NextRequest, NextResponse } from 'next/server';
import { AI_DVI_FLAG, AI_TRANSLATION_FLAG, aiGate } from '@/lib/ai/requestGate';
import { getTextProvider } from '@/lib/ai/text/providerFactory';
import { budgetState, monthlyBudgetUsd, monthStartUtc, readMonthUsage } from '@/lib/ai/budget';

export async function GET(req: NextRequest) {
  const gate = await aiGate(req, ['owner', 'manager'], [AI_TRANSLATION_FLAG, AI_DVI_FLAG]);
  if (!gate.ok) return NextResponse.json({ enabled: false, reason: gate.reason }, { status: gate.status === 200 ? 200 : gate.status });

  const provider = getTextProvider();
  try {
    const { getAdminDb } = await import('@/lib/supabaseServer');
    const usage = await readMonthUsage(getAdminDb());
    return NextResponse.json({
      enabled: true,
      monthStart: monthStartUtc(),
      requests: usage.requests,
      ...budgetState(usage.spentUsd, monthlyBudgetUsd()),
      provider: provider?.id ?? null,
      model: provider?.model ?? null,
    });
  } catch (e) {
    return NextResponse.json({
      enabled: true,
      error: e instanceof Error ? e.message : 'Usage unavailable',
      provider: provider?.id ?? null,
      model: provider?.model ?? null,
    });
  }
}
