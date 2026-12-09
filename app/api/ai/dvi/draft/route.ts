export const dynamic = 'force-dynamic';
// POST /api/ai/dvi/draft — suggest a status and a plain-English explanation
// for one checklist item.
//
// Behind ai_dvi (default off) and the same shop gate and monthly cap as the
// translation pilot. The reply is a draft. This route does not write the
// inspection and does not set a price. A failure answers 200 with draft: null
// so the technician can finish the inspection by hand.

import { NextRequest, NextResponse } from 'next/server';
import { AI_DVI_FEATURE, AI_DVI_FLAG, aiGate } from '@/lib/ai/requestGate';
import { getTextProvider } from '@/lib/ai/text/providerFactory';
import type { TextImageInput } from '@/lib/ai/text/types';
import { budgetState, costToRecord, monthlyBudgetUsd, readMonthUsage, recordAiUsage } from '@/lib/ai/budget';
import {
  dviSystemPrompt, dviUserMessage, parseAiDraft, redactShopPrivate,
  isOwnPhotoPath, MAX_DVI_NOTES_CHARS, MAX_DVI_OUTPUT_TOKENS, MAX_DVI_TRANSCRIPT_CHARS,
} from '@/lib/dvi/draft';
import { storedAssetPath } from '@/lib/dvi/storagePaths';
import { downloadShopAsset } from '@/lib/dvi/loadShopAsset';

const MAX_IMAGE_BYTES = 3_500_000;

function skip(reason: string, status = 200) {
  return NextResponse.json({ draft: null, reason }, { status });
}

export async function POST(req: NextRequest) {
  try {
    const gate = await aiGate(req, undefined, AI_DVI_FLAG);
    if (!gate.ok) return skip(gate.reason, gate.status);

    const body = await req.json().catch(() => ({})) as {
      inspectionId?: unknown; itemId?: unknown; itemName?: unknown;
      notes?: unknown; transcript?: unknown; photoUrl?: unknown;
    };
    const inspectionId = typeof body.inspectionId === 'string' ? body.inspectionId : '';
    const itemId = typeof body.itemId === 'string' ? body.itemId : '';
    if (!inspectionId || !itemId) return skip('bad_request', 400);

    const { getAdminDb } = await import('@/lib/supabaseServer');
    const db = getAdminDb();
    const { data: ins, error } = await db
      .from('inspections')
      .select('id, shop_id')
      .eq('id', inspectionId)
      .eq('shop_id', gate.shopId)
      .maybeSingle();
    if (error || !ins) return skip('not_found', 404);

    const notes = redactShopPrivate(body.notes, MAX_DVI_NOTES_CHARS);
    const transcript = redactShopPrivate(body.transcript, MAX_DVI_TRANSCRIPT_CHARS);
    const itemName = redactShopPrivate(body.itemName, 200) || 'Inspection item';

    const provider = getTextProvider();
    if (!provider) return skip('no_provider');

    let spent: number;
    try { spent = (await readMonthUsage(db)).spentUsd; }
    catch (e) {
      console.error('[ai:dvi] budget read failed', e instanceof Error ? e.message : e);
      return skip('budget_unavailable');
    }
    if (!budgetState(spent, monthlyBudgetUsd()).allowed) return skip('over_budget');

    const images: TextImageInput[] = [];
    const photoPath = storedAssetPath(typeof body.photoUrl === 'string' ? body.photoUrl : null);
    if (photoPath && isOwnPhotoPath(inspectionId, photoPath)) {
      const file = await downloadShopAsset(photoPath, MAX_IMAGE_BYTES);
      if (file && /^image\/(jpeg|png|webp)$/.test(file.contentType)) {
        images.push({ dataUrl: `data:${file.contentType};base64,${Buffer.from(file.bytes).toString('base64')}` });
      }
    }

    const result = await provider.complete({
      system: dviSystemPrompt(),
      user: dviUserMessage({ itemName, notes, transcript }),
      maxOutputTokens: MAX_DVI_OUTPUT_TOKENS,
      images,
    });
    if (!result) return skip('provider_failed');

    await recordAiUsage(db, {
      shop_id: gate.shopId,
      user_id: gate.userId,
      feature: AI_DVI_FEATURE,
      provider: result.provider,
      model: result.model,
      input_tokens: result.inputTokens,
      output_tokens: result.outputTokens,
      cost_usd: costToRecord(result.reportedCostUsd, result.inputTokens, result.outputTokens, provider.pricePerMTok),
      cost_reported: result.reportedCostUsd != null,
    });

    const parsed = parseAiDraft(result.text);
    if (!parsed) return skip('unusable_reply');
    return NextResponse.json({
      draft: { ...parsed, model: result.model, draftedAt: new Date().toISOString() },
      source: 'ai',
    });
  } catch (e) {
    console.error('[ai:dvi] draft', e instanceof Error ? e.message : e);
    return skip('error');
  }
}
