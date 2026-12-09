/**
 * Who may use the AI pilot. Server-only.
 *
 * Owner decision (2026-11-27): D1 Imports' own shops only, never paying
 * customers. Two independent gates, both required:
 *   1. the shop is one of INTERNAL_SHOP_IDS (code, not a setting), and
 *   2. the feature flag passed by the caller evaluates ON.
 * The default flag is `ai_translation`, so the translation pilot is unchanged.
 * AI vehicle inspection passes `ai_dvi`. A list passes when any one of those
 * flags is on (the usage meter). A flag switched on globally from Settings
 * still cannot reach a shop outside INTERNAL_SHOP_IDS.
 */
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import type { NextRequest } from 'next/server';
import { INTERNAL_SHOP_IDS } from '@/lib/demo-seed/guards';
import { resolveRequestShop } from '@/lib/shops/requestShop';
import { isEnabled } from '@/lib/featureFlags/featureFlagService';
import { getFeatureFlagEnvironment } from '@/lib/environment';

export const AI_TRANSLATION_FLAG = 'ai_translation';
export const AI_DVI_FLAG = 'ai_dvi';
/** Stored on every AI inspection call in ai_usage_events.feature. */
export const AI_DVI_FEATURE = 'ai_dvi';

export function isInternalShop(shopId: string): boolean {
  return INTERNAL_SHOP_IDS.includes(shopId);
}

export type GateResult =
  | { ok: true; userId: string; shopId: string; role: string }
  | { ok: false; status: number; reason: 'unauthorized' | 'no_shop' | 'not_internal' | 'flag_off' };

export async function aiGate(
  req: NextRequest,
  allowedRoles?: readonly string[],
  flagKey: string | readonly string[] = AI_TRANSLATION_FLAG,
): Promise<GateResult> {
  const cookieStore = await cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } },
  );
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, status: 401, reason: 'unauthorized' };

  const membership = await resolveRequestShop(supabase, user.id, req.headers.get('x-shop-id'), allowedRoles);
  if (!membership) return { ok: false, status: 403, reason: 'no_shop' };
  if (!isInternalShop(membership.shop_id)) return { ok: false, status: 403, reason: 'not_internal' };

  const flagCtx = {
    userId: user.id, shopId: membership.shop_id, role: membership.role, environment: getFeatureFlagEnvironment(),
  };
  const flagKeys = typeof flagKey === 'string' ? [flagKey] : [...flagKey];
  let on = false;
  for (const key of flagKeys) {
    if (await isEnabled(key, flagCtx)) { on = true; break; }
  }
  if (!on) return { ok: false, status: 200, reason: 'flag_off' };

  return { ok: true, userId: user.id, shopId: membership.shop_id, role: membership.role };
}
