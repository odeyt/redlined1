/**
 * Which shops the review-request job may email, and from when.
 *
 * Shop scope wins over global, including when the shop row is off. The job
 * has no signed-in user, so role and user rows are not a way to turn sending
 * on. Enable one shop with a shop-scoped row; leave the global row off.
 */
import type { FeatureFlag } from '@/lib/featureFlags/types';

export const REVIEW_REQUESTS_FLAG = 'review_requests';

export function reviewFlagRows(flags: FeatureFlag[]): FeatureFlag[] {
  return flags.filter(f => f.flag_key === REVIEW_REQUESTS_FLAG);
}

/** The row that decides this shop, or null when nothing matches. */
export function winningReviewFlag(flags: FeatureFlag[], shopId: string): FeatureFlag | null {
  const rows = reviewFlagRows(flags);
  const shop = rows.find(f => f.scope === 'shop' && f.shop_id === shopId);
  if (shop) return shop;
  const env = rows.find(f => f.scope === 'environment' && f.environment === 'production');
  if (env) return env;
  return rows.find(f => f.scope === 'global') ?? null;
}

export function reviewFlagOn(flags: FeatureFlag[], shopId: string): boolean {
  return winningReviewFlag(flags, shopId)?.enabled === true;
}

/**
 * Shops with an enabled shop-scoped row. When the global row is on, the
 * caller also has to consider every shop that has saved a review link, then
 * drop any shop whose own row is off.
 */
export function explicitlyEnabledShopIds(flags: FeatureFlag[]): string[] {
  const ids = new Set<string>();
  for (const row of reviewFlagRows(flags)) {
    if (row.scope === 'shop' && row.shop_id && row.enabled) ids.add(row.shop_id);
  }
  return [...ids];
}

export function globalReviewFlagOn(flags: FeatureFlag[]): boolean {
  return reviewFlagRows(flags).some(f => f.scope === 'global' && f.enabled);
}
