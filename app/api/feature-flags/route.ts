import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import {
  getFlags,
  getAllFlagRows,
  invalidateCache,
  getCurrentEnvironment,
} from '@/lib/featureFlags/featureFlagService';
import { getAdminDb } from '@/lib/supabaseServer';
import { normalizeScopeKey, saveFlagRow } from '@/lib/featureFlags/saveFlagRow';
import { forbidden, isPlatformOwnerEmail, verifyPlatformOwner } from '@/lib/adminAuth';

async function getAuthContext(req: NextRequest) {
  const cookieStore = await cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } }
  );

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const shopId = req.headers.get('x-shop-id') ??
    cookieStore.get('shopId')?.value ?? '';

  const { data: suRow } = await supabase
    .from('shop_users')
    .select('role')
    .eq('user_id', user.id)
    .eq('shop_id', shopId)
    .maybeSingle();

  return {
    userId: user.id,
    email: user.email ?? null,
    shopId,
    role: (suRow as { role?: string } | null)?.role ?? '',
    environment: getCurrentEnvironment(),
  };
}

// ── GET /api/feature-flags ────────────────────────────────────────────────────
// Returns evaluated flag map for the current user, plus all flag rows for the
// platform owner. Rows span every shop, so a shop role is not enough.

export async function GET(req: NextRequest) {
  try {
    const ctx = await getAuthContext(req);
    if (!ctx) return NextResponse.json({ flags: {} }, { status: 200 });

    const [flagMap, allRows] = await Promise.all([
      getFlags(ctx),
      isPlatformOwnerEmail(ctx.email) ? getAllFlagRows(ctx.shopId) : Promise.resolve(undefined),
    ]);

    // Redline AI is the one flag whose evaluated value is not the whole
    // story: a Professional/Business/Enterprise plan also grants it
    // (lib/redline-ai/access). Report the access decision under the flag
    // key so the sidebar module and AppShell route behave exactly as the
    // /api/redline-ai gate does. The flag ROWS above are untouched — this
    // changes only the evaluated value this response carries.
    if (ctx.shopId) {
      const { isRedlineAiEnabled } = await import('@/lib/redline-ai/access');
      flagMap.redline_ai = await isRedlineAiEnabled(ctx);
    }

    return NextResponse.json({
      flags: flagMap,
      ...(allRows !== undefined ? { rows: allRows } : {}),
    });
  } catch {
    return NextResponse.json({ flags: {} });
  }
}

// ── POST /api/feature-flags ───────────────────────────────────────────────────
// Upsert a flag row. Platform owner only: a row can apply to every shop, and
// some flags grant pilot or paid features.

export async function POST(req: NextRequest) {
  try {
    const admin = await verifyPlatformOwner(req);
    if (!admin.authorized) return forbidden('Platform owner only');

    const body = await req.json() as {
      flag_key: string;
      display_name?: string;
      description?: string;
      enabled: boolean;
      scope?: string;
      shop_id?: string | null;
      user_id?: string | null;
      role?: string | null;
      environment?: string | null;
    };

    if (!body.flag_key) return NextResponse.json({ error: 'flag_key required' }, { status: 400 });

    // Not an upsert — see lib/featureFlags/saveFlagRow.ts.
    const { error } = await saveFlagRow(getAdminDb(), normalizeScopeKey(body), {
      enabled: body.enabled,
      display_name: body.display_name ?? body.flag_key,
      description: body.description ?? '',
    });

    if (error) return NextResponse.json({ error }, { status: 500 });

    // Every shop's cache, not just the caller's: a global flag applies to all
    // of them, and the other location would otherwise keep the old value.
    invalidateCache();
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
