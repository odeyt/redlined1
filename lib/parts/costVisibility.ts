/**
 * Part cost, for people who may not see it.
 *
 * Every price a parts provider returns is a SOURCE price: what the shop would
 * pay. A search result carries no customer price at all. So for a role that
 * may not see cost (technicians; and the advisor voice assistant, which never
 * says cost, owner decision 2026-12-18), a result keeps what the part IS and
 * loses what it COSTS.
 *
 * Stripped on the server, before the response leaves it. Hiding a figure in
 * the browser still sends it, and anyone can read a network response.
 *
 * Listing links go too: a marketplace page shows its price.
 */
import type { NormalizedPartResult } from './types';

/** Fields that state, or lead straight to, what the shop would pay. */
export const PART_COST_FIELDS = [
  'itemPrice',
  'shippingCost',
  'estimatedTax',
  'estimatedImportDuty',
  'landedCost',
  'landedCostCompleteness',
  'productUrl',
  'affiliateUrl',
] as const satisfies readonly (keyof NormalizedPartResult)[];

/** Recommendation reasons that compare prices, e.g. "Lowest landed cost". */
const PRICE_REASON = /\b(cost|price)\b/i;

type WithRecommendation = { recommendation?: { reasons?: string[] } };

/** A copy of the result without its cost. The input is not changed. */
export function stripPartCost<T extends NormalizedPartResult & WithRecommendation>(result: T): T {
  const copy = { ...result } as Record<string, unknown>;
  for (const field of PART_COST_FIELDS) delete copy[field];
  if (result.recommendation) {
    copy.recommendation = {
      ...result.recommendation,
      reasons: (result.recommendation.reasons ?? []).filter(r => !PRICE_REASON.test(r)),
    };
  }
  return copy as T;
}
