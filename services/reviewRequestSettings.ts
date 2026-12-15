/**
 * The shop's Google review link, read and written on its own.
 *
 * Kept out of fetchShopSettings on purpose: naming a column PostgREST has
 * not seen yet fails the whole settings load. A missing column here only
 * hides this panel's field.
 *
 * Saved on the active shop only. Each location has its own Google listing.
 */
import { supabase } from '@/lib/supabase';
import { recordAudit } from '@/lib/domain/auditFromBrowser';
import { AUDIT } from '@/lib/domain/audit';
import { getShopId } from '@/lib/shopStore';
import { isGoogleReviewUrl } from '@/lib/reviewRequests/url';

export type GoogleReviewUrlResult =
  | { ok: true; url: string }
  | { ok: false; reason: 'missing_column' | 'unavailable' };

export async function fetchGoogleReviewUrl(): Promise<GoogleReviewUrlResult> {
  const shopId = getShopId();
  if (!shopId) return { ok: false, reason: 'unavailable' };
  try {
    const { data, error } = await supabase
      .from('shop_settings')
      .select('google_review_url')
      .eq('shop_id', shopId)
      .maybeSingle();
    if (error) {
      if (error.code === 'PGRST204' || error.code === '42703') return { ok: false, reason: 'missing_column' };
      return { ok: false, reason: 'unavailable' };
    }
    return { ok: true, url: (data?.google_review_url as string | null) ?? '' };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

export async function saveGoogleReviewUrl(url: string): Promise<void> {
  const shopId = getShopId();
  if (!shopId) throw new Error('No active shop.');
  const trimmed = url.trim();
  if (trimmed && !isGoogleReviewUrl(trimmed)) {
    throw new Error('Enter an https link to the Google review page.');
  }
  const value = trimmed || null;
  const { error, count } = await supabase
    .from('shop_settings')
    .update({ google_review_url: value }, { count: 'exact' })
    .eq('shop_id', shopId);
  if (error) {
    if (error.code === 'PGRST204' || error.code === '42703') {
      throw new Error('Review links are not available yet. The database update has not been applied.');
    }
    throw new Error('Could not save the review link.');
  }
  if (count === 0) {
    throw new Error('The review link was not saved. Save shop branding first, then try again.');
  }
  await recordAudit({
    action: AUDIT.settingsUpdated,
    entityType: 'shop_settings',
    entityId: shopId,
    after: { fieldsChanged: ['google_review_url'], google_review_url: value ? 'set' : 'cleared' },
  });
}
