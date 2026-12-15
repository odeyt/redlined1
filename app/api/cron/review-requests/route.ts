/**
 * Scheduled Google review requests. Vercel Cron can call GET.
 *
 * Not listed in vercel.json. Adding a cron there would hit production on
 * the next deploy. While every shop's review_requests flag is off, a call
 * that passes the secret still sends nothing.
 *
 * CRON_SECRET must be set or this route answers 401. The service-role
 * client is created here and nowhere in the browser.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getTrustedSiteUrl } from '@/lib/apiHelpers';
import { reviewAdminDb } from '@/lib/reviewRequests/adminDb';
import { cronAuthorized } from '@/lib/reviewRequests/cronAuth';
import { reviewMailTransport } from '@/lib/reviewRequests/mail';
import { runReviewRequests } from '@/lib/reviewRequests/runner';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function handle(req: NextRequest) {
  if (!cronAuthorized(req.headers.get('authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = reviewAdminDb();
  if (!db) {
    return NextResponse.json({ error: 'Not configured' }, { status: 503 });
  }

  const apiKey = process.env.RESEND_API_KEY;
  const transport = apiKey ? reviewMailTransport(apiKey) : null;

  try {
    const report = await runReviewRequests({
      db,
      transport,
      appUrl: getTrustedSiteUrl(),
    });
    return NextResponse.json(report);
  } catch {
    return NextResponse.json({ error: 'Review request run failed' }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
