/**
 * Unsubscribe from review-request emails.
 *
 * GET shows a confirm button and does not change anything. Mail scanners
 * fetch links; opening the link must not opt the customer out.
 * POST sets customers.email_opt_out_at. The same POST is what a mail
 * client's one-click unsubscribe sends.
 *
 * The token in the query string is the credential. No session. No email
 * address is shown.
 */
import { NextRequest, NextResponse } from 'next/server';
import { reviewAdminDb } from '@/lib/reviewRequests/adminDb';
import { applyUnsubscribe, unsubscribeState } from '@/lib/reviewRequests/unsubscribe';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function page(title: string, body: string, status = 200): NextResponse {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${title}</title></head>
<body style="margin:0;font-family:Arial,Helvetica,sans-serif;background:#f4f4f5;color:#18181b;">
<main style="max-width:480px;margin:48px auto;padding:28px;background:#fff;border-radius:10px;">
<h1 style="font-size:20px;margin:0 0 12px;">${title}</h1>${body}</main></body></html>`;
  return new NextResponse(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}

const INVALID = () => page(
  'This link is not valid',
  '<p style="line-height:1.6;">This unsubscribe link is incomplete or has been changed. Use the link from the review email.</p>',
  400,
);

function attr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export async function GET(req: NextRequest) {
  const db = reviewAdminDb();
  if (!db) return page('Something went wrong', '<p style="line-height:1.6;">Please try the link again in a few minutes.</p>', 503);
  const token = req.nextUrl.searchParams.get('token') ?? '';
  let state: 'invalid' | 'ready' | 'already';
  try {
    state = await unsubscribeState(db, token);
  } catch {
    return page('Something went wrong', '<p style="line-height:1.6;">Please try the link again in a few minutes.</p>', 500);
  }
  if (state === 'invalid') return INVALID();
  if (state === 'already') {
    return page(
      'You are already unsubscribed',
      '<p style="line-height:1.6;">You will not receive review request emails.</p>',
    );
  }
  const action = `/api/review-requests/unsubscribe?token=${encodeURIComponent(token)}`;
  return page(
    'Unsubscribe from review emails?',
    `<p style="line-height:1.6;">You will stop receiving emails that ask for a Google review. Invoices and other shop messages are not affected.</p>
<form method="post" action="${attr(action)}">
<button type="submit" style="margin-top:8px;padding:12px 20px;font-size:15px;font-weight:bold;border:0;border-radius:8px;background:#cc0000;color:#fff;cursor:pointer;">Unsubscribe</button>
</form>`,
  );
}

export async function POST(req: NextRequest) {
  const db = reviewAdminDb();
  if (!db) return page('Something went wrong', '<p style="line-height:1.6;">Please try the link again in a few minutes.</p>', 503);
  const token = req.nextUrl.searchParams.get('token') ?? '';
  try {
    const result = await applyUnsubscribe(db, token, new Date().toISOString());
    if (result === 'invalid') return INVALID();
    return page(
      'You are unsubscribed',
      '<p style="line-height:1.6;">You will not receive review request emails.</p>',
    );
  } catch {
    return page('Something went wrong', '<p style="line-height:1.6;">Please try the link again in a few minutes.</p>', 500);
  }
}
