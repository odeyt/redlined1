import { NextRequest, NextResponse } from 'next/server';
import { getServiceRoleDb } from '@/lib/supabaseServer';
import { shareLinkExpired } from '@/lib/dvi/shareLink';

function expired() {
  return NextResponse.json(
    { error: 'This inspection link has expired. Ask the shop for a new link.' },
    { status: 410 },
  );
}

function unavailable() {
  // The customer has no session. Approval reads and writes by share token with
  // the service role, which bypasses RLS. Without that key this used to build
  // a client from an empty key and throw. It now refuses, and it does not
  // fall back to the anon key: that role cannot read inspections.
  console.error('[inspection-approve] SUPABASE_SERVICE_ROLE_KEY is not set; refusing to use the anon key');
  return NextResponse.json({ error: 'Inspection report is temporarily unavailable.' }, { status: 503 });
}

// POST: customer submits approval decision via share token (public — no auth)
export async function POST(req: NextRequest) {
  try {
    const { token, approvedBy, approvedItems, declinedItems, customerMessage } = await req.json();

    if (!token || !approvedBy?.trim()) {
      return NextResponse.json({ error: 'Token and name are required.' }, { status: 400 });
    }

    const db = getServiceRoleDb();
    if (!db) return unavailable();

    const { data: ins, error } = await db
      .from('inspections')
      .select('*')
      .eq('share_token', token)
      .single();

    if (error || !ins) return NextResponse.json({ error: 'Inspection not found.' }, { status: 404 });
    if (shareLinkExpired(ins.share_expires_at)) return expired();

    if (ins.customer_approval?.approvedAt) {
      return NextResponse.json({ error: 'This inspection has already been approved.' }, { status: 409 });
    }

    const allDeclined = (approvedItems ?? []).length === 0 && (declinedItems ?? []).length > 0;
    const partial = (approvedItems ?? []).length > 0 && (declinedItems ?? []).length > 0;
    const decision = allDeclined ? 'declined' : partial ? 'partial' : 'approved';

    const approval = {
      approvedBy: approvedBy.trim(),
      approvedAt: new Date().toISOString(),
      decision,
      approvedItems: approvedItems ?? [],
      declinedItems: declinedItems ?? [],
      customerMessage: customerMessage?.trim() ?? '',
    };

    const newStatus =
      decision === 'approved' ? 'Customer Approved' :
      decision === 'partial'  ? 'Partially Approved' :
                                'Customer Declined';

    await db.from('inspections').update({
      customer_approval: approval,
      status: newStatus,
    }).eq('id', ins.id);

    return NextResponse.json({ ok: true, decision, newStatus });
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Unknown error' }, { status: 500 });
  }
}

// GET: fetch current approval state by token (for polling / re-load)
export async function GET(req: NextRequest) {
  try {
    const token = req.nextUrl.searchParams.get('token');
    if (!token) return NextResponse.json({ error: 'Missing token' }, { status: 400 });

    const db = getServiceRoleDb();
    if (!db) return unavailable();

    const { data: ins, error } = await db
      .from('inspections')
      .select('*')
      .eq('share_token', token)
      .single();

    if (error || !ins) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (shareLinkExpired(ins.share_expires_at)) return expired();
    return NextResponse.json({ customerApproval: ins.customer_approval ?? null, status: ins.status });
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Unknown error' }, { status: 500 });
  }
}
