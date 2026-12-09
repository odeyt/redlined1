export const dynamic = 'force-dynamic';
// POST /api/ai/dvi/transcribe — English transcript of one voice note.
//
// The text provider cannot take audio, so this uses the speech provider
// (xAI /v1/stt, same API key). Same gate, same monthly cap, feature ai_dvi.
// A failure leaves the recording in place and returns transcript: null.

import { NextRequest, NextResponse } from 'next/server';
import { AI_DVI_FEATURE, AI_DVI_FLAG, aiGate } from '@/lib/ai/requestGate';
import { getSpeechProvider } from '@/lib/ai/speech/providerFactory';
import { speechCostUsd } from '@/lib/ai/speech/xaiSpeech';
import { budgetState, monthlyBudgetUsd, readMonthUsage, recordAiUsage } from '@/lib/ai/budget';
import { isOwnVoicePath, redactShopPrivate, MAX_DVI_TRANSCRIPT_CHARS } from '@/lib/dvi/draft';
import { downloadShopAsset } from '@/lib/dvi/loadShopAsset';

const MAX_AUDIO_BYTES = 8_000_000;

function skip(reason: string, status = 200) {
  return NextResponse.json({ transcript: null, reason }, { status });
}

export async function POST(req: NextRequest) {
  try {
    const gate = await aiGate(req, undefined, AI_DVI_FLAG);
    if (!gate.ok) return skip(gate.reason, gate.status);

    const body = await req.json().catch(() => ({})) as {
      inspectionId?: unknown; voicePath?: unknown;
    };
    const inspectionId = typeof body.inspectionId === 'string' ? body.inspectionId : '';
    const voicePath = typeof body.voicePath === 'string' ? body.voicePath : '';
    if (!inspectionId || !isOwnVoicePath(inspectionId, voicePath)) return skip('bad_request', 400);

    const { getAdminDb } = await import('@/lib/supabaseServer');
    const db = getAdminDb();
    const { data: ins, error } = await db
      .from('inspections')
      .select('id')
      .eq('id', inspectionId)
      .eq('shop_id', gate.shopId)
      .maybeSingle();
    if (error || !ins) return skip('not_found', 404);

    const provider = getSpeechProvider();
    if (!provider) return skip('no_provider');

    let spent: number;
    try { spent = (await readMonthUsage(db)).spentUsd; }
    catch (e) {
      console.error('[ai:dvi] budget read failed', e instanceof Error ? e.message : e);
      return skip('budget_unavailable');
    }
    if (!budgetState(spent, monthlyBudgetUsd()).allowed) return skip('over_budget');

    const file = await downloadShopAsset(voicePath, MAX_AUDIO_BYTES);
    if (!file) return skip('audio_unavailable');

    const ext = voicePath.endsWith('.m4a') ? 'm4a' : 'webm';
    const result = await provider.transcribe({
      audio: file.bytes,
      mimeType: file.contentType || (ext === 'm4a' ? 'audio/mp4' : 'audio/webm'),
      filename: `note.${ext}`,
      language: 'en',
    });
    if (!result) return skip('provider_failed');

    await recordAiUsage(db, {
      shop_id: gate.shopId,
      user_id: gate.userId,
      feature: AI_DVI_FEATURE,
      provider: result.provider,
      model: result.model,
      input_tokens: 0,
      output_tokens: 0,
      cost_usd: speechCostUsd(result.reportedCostUsd, result.durationSeconds, file.bytes.byteLength, provider.usdPerHour),
      cost_reported: result.reportedCostUsd != null,
    });

    const transcript = redactShopPrivate(result.text, MAX_DVI_TRANSCRIPT_CHARS);
    if (!transcript) return skip('empty_transcript');
    return NextResponse.json({ transcript, source: 'ai' });
  } catch (e) {
    console.error('[ai:dvi] transcribe', e instanceof Error ? e.message : e);
    return skip('error');
  }
}
