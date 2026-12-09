/**
 * The customer's side of an appointment reminder. Signed out: the token in the
 * link is the authentication. GET only reads, because mail scanners follow
 * links; an answer needs a POST from the page.
 */
import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase-server';
import { readLink, recordAnswer } from '@/lib/appointmentReminders/response';

const GONE = 'This link is no longer valid. Please contact the shop.';
const FAILED = 'Something went wrong. Please contact the shop.';

export async function GET(req: NextRequest) {
  try {
    const found = await readLink(createServerSupabase(), req.nextUrl.searchParams.get('token') ?? '');
    if (found === 'gone') return NextResponse.json({ error: GONE }, { status: 404 });
    return NextResponse.json(found.view);
  } catch (e) {
    console.error('[appointment-response] read failed', e);
    return NextResponse.json({ error: FAILED }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { token?: unknown; answer?: unknown; note?: unknown } | null;
  const answer = body?.answer;
  if (typeof body?.token !== 'string' || (answer !== 'confirmed' && answer !== 'reschedule_requested')) {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  try {
    const result = await recordAnswer(
      createServerSupabase(), body.token, answer, typeof body.note === 'string' ? body.note : '',
    );
    if (result === 'gone') return NextResponse.json({ error: GONE }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error('[appointment-response] save failed', e);
    return NextResponse.json({ error: FAILED }, { status: 500 });
  }
}
