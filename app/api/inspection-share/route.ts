import { NextRequest, NextResponse } from 'next/server';
import { getUserScopedDb, getServiceRoleDb } from '@/lib/supabaseServer';
import { readBearerToken, requireShopRole } from '@/lib/serverAuth';
import { signStoredUrls } from '@/lib/storage/signServer';
import { shareExpiryFrom, shareLinkExpired, writeShareToken } from '@/lib/dvi/shareLink';
import { isReportReviewed, toCustomerItem } from '@/lib/dvi/customerView';
import { resolveCustomerItems } from '@/lib/dvi/resolveEstimatePrice';

function generateToken(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => chars[b % chars.length]).join('');
}

// POST: generate or return existing share token for an inspection
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { inspectionId, shopId } = body as { inspectionId?: string; shopId?: string };
    const revoke = (body as { revoke?: unknown }).revoke === true;
    if (!inspectionId || !shopId) return NextResponse.json({ error: 'Missing fields' }, { status: 400 });

    // shopId is only the inspection's shop. Membership is checked against the
    // user auth.getUser() resolved from the bearer token, not against the body.
    // The read and the token write then run as that user, so row-level security
    // applies even though the service-role key is what verified the token.
    if (!getServiceRoleDb()) {
      console.error('[inspection-share] SUPABASE_SERVICE_ROLE_KEY is not set; refusing to mint a share link');
      return NextResponse.json({ error: 'Inspection sharing is temporarily unavailable.' }, { status: 503 });
    }
    const auth = await requireShopRole(req, shopId);
    if (!auth.ok) return auth.response;
    const db = getUserScopedDb(readBearerToken(req));

    const { data: ins, error } = await db
      .from('inspections')
      .select('*')
      .eq('id', inspectionId)
      .eq('shop_id', shopId)
      .single();

    if (error) return NextResponse.json({ error: error.message || 'Database error' }, { status: 500 });
    if (!ins) return NextResponse.json({ error: 'Inspection not found — verify shop ID matches' }, { status: 404 });

    // An existing link with no expiry recorded stays as it is. Revoke, or an
    // expiry that has passed, replaces the token. The old token stops matching.
    if (ins.share_token && !revoke && !shareLinkExpired(ins.share_expires_at)) {
      return NextResponse.json({
        token: ins.share_token,
        expiresAt: typeof ins.share_expires_at === 'string' ? ins.share_expires_at : null,
      });
    }

    const token = generateToken();
    const expiresAt = shareExpiryFrom();
    const written = await writeShareToken(db, { id: inspectionId, shopId, token, expiresAt });
    if (written.error) return NextResponse.json({ error: written.error.message ?? 'Could not save the link' }, { status: 500 });

    return NextResponse.json({ token, expiresAt: written.expiresAt });
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Unknown error' }, { status: 500 });
  }
}

// GET: public share link. The customer has no session. The unguessable
// share_token is what authorizes this one row. In production the service-role
// key is set, so this bypasses RLS and still returns that row after the anon
// policy is removed. Without the key this refuses: it does not query as anon,
// because that role can no longer read inspections.
export async function GET(req: NextRequest) {
  try {
    const token = req.nextUrl.searchParams.get('token');
    if (!token) return NextResponse.json({ error: 'Missing token' }, { status: 400 });

    const db = getServiceRoleDb();
    if (!db) {
      console.error('[inspection-share] SUPABASE_SERVICE_ROLE_KEY is not set; refusing to read inspections as anon');
      return NextResponse.json({ error: 'Inspection report is temporarily unavailable.' }, { status: 503 });
    }
    const { data: ins, error } = await db
      .from('inspections')
      .select('*')
      .eq('share_token', token)
      .single();
    if (error || !ins) return NextResponse.json({ error: 'Inspection not found' }, { status: 404 });
    if (shareLinkExpired(ins.share_expires_at)) {
      return NextResponse.json({ error: 'This inspection link has expired. Ask the shop for a new link.' }, { status: 410 });
    }

    const { data: shop }     = await db.from('shops').select('name').eq('id', ins.shop_id).single();
    const { data: settings } = await db.from('shop_settings').select('*').eq('shop_id', ins.shop_id).single();

    let items: Array<Record<string, unknown>> = [];
    try {
      const raw = ins.items;
      items = Array.isArray(raw) ? raw : JSON.parse(raw ?? '[]');
    } catch { items = []; }

    // The customer opening this link has no session and cannot sign a storage
    // URL themselves, so we hand them short-lived signed ones. Batched: a
    // report can carry dozens of photos plus the logo, and signing them one
    // at a time is what makes the page crawl. Anything that fails to sign
    // keeps its stored URL rather than vanishing from the report.
    // AI drafts, transcripts, and voice paths stay off this response.
    // The explanation is included only after a technician marks the report
    // reviewed. Price comes from the linked estimate line, not from the item.
    const reviewed = isReportReviewed(ins);
    let customerItems;
    try {
      customerItems = await resolveCustomerItems(db, ins.shop_id, items, reviewed);
    } catch (err) {
      console.error('[inspection-share] price lookup failed', err instanceof Error ? err.message : err);
      customerItems = items.map(it => toCustomerItem(it, reviewed, null));
    }

    const signed = await signStoredUrls([
      settings?.logo_url,
      ...customerItems.map(it => it.photoUrl || null),
    ]);
    const signedItems = customerItems.map(it =>
      it.photoUrl && signed.has(it.photoUrl)
        ? { ...it, photoUrl: signed.get(it.photoUrl) }
        : it,
    );

    return NextResponse.json({
      inspection: { ...ins, items: signedItems },
      shopName:     shop?.name         ?? 'My Shop',
      shopPhone:    settings?.phone    ?? '',
      shopAddress:  settings?.address  ?? '',
      shopLogoUrl:  signed.get(settings?.logo_url ?? '') ?? settings?.logo_url ?? '',
      shopEmail:    settings?.email    ?? '',
    });
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Unknown error' }, { status: 500 });
  }
}
