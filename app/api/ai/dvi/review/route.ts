export const dynamic = 'force-dynamic';
// POST /api/ai/dvi/review — a technician accepts the draft.
//
// Writes the checklist they confirmed and stamps ai_reviewed_at. The customer
// report shows the explanation only after that stamp. This does not change
// the estimate, the job card, or customer_approval.
// Behind ai_dvi. If the review columns are not on the database yet, the
// checklist still saves and the report stays unreviewed.

import { NextRequest, NextResponse } from 'next/server';
import { AI_DVI_FLAG, aiGate } from '@/lib/ai/requestGate';
import { cleanItemsForStorage, saveInspectionReview } from '@/lib/dvi/reviewSave';

export async function POST(req: NextRequest) {
  try {
    const gate = await aiGate(req, undefined, AI_DVI_FLAG);
    if (!gate.ok) {
      return NextResponse.json(
        { ok: false, reason: gate.reason },
        { status: gate.status === 200 ? 200 : gate.status },
      );
    }

    const body = await req.json().catch(() => ({})) as {
      inspectionId?: unknown; items?: unknown; reviewerName?: unknown;
    };
    const inspectionId = typeof body.inspectionId === 'string' ? body.inspectionId : '';
    const items = cleanItemsForStorage(body.items);
    if (!inspectionId || !items) {
      return NextResponse.json({ ok: false, reason: 'bad_request' }, { status: 400 });
    }

    const { getAdminDb } = await import('@/lib/supabaseServer');
    const db = getAdminDb();
    const { data: ins, error } = await db
      .from('inspections')
      .select('id')
      .eq('id', inspectionId)
      .eq('shop_id', gate.shopId)
      .maybeSingle();
    if (error || !ins) return NextResponse.json({ ok: false, reason: 'not_found' }, { status: 404 });

    const reviewerName = typeof body.reviewerName === 'string' ? body.reviewerName.trim().slice(0, 120) : '';
    const reviewedBy = reviewerName || gate.userId;
    const written = await saveInspectionReview(db, {
      id: inspectionId,
      shopId: gate.shopId,
      items,
      reviewedAt: new Date().toISOString(),
      reviewedBy,
    });
    if (!written.ok) {
      return NextResponse.json({
        ok: false,
        reason: written.reason,
        itemsSaved: written.itemsSaved,
      }, { status: written.reason === 'migration_required' ? 200 : 500 });
    }
    return NextResponse.json({ ok: true, reviewedBy, itemsSaved: true });
  } catch (e) {
    console.error('[ai:dvi] review', e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, reason: 'error' }, { status: 500 });
  }
}
