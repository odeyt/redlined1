/**
 * Shop-ops keys: the Hermes bot (docs/api/hermes-integration-audit.md).
 *
 * A key that can open job cards works the front desk, so it needs customer,
 * vehicle and document writes together. That is more reach than any other key
 * has, so holding `job_cards:write` also takes two things away, in withApi:
 *
 *   - every write stops while `api_v1_shop_ops` is off, even on endpoints
 *     with no flag of their own, so one switch stops the bot;
 *   - it may not convert an estimate, which changes a document that is no
 *     longer a draft.
 *
 * Decided by the scope rather than the key's name, so renaming a key cannot
 * loosen it.
 */
import type { ApiFlag } from './flags';
import type { ApiPrincipal } from './principal';

export const SHOP_OPS_FLAG: ApiFlag = 'api_v1_shop_ops';

export function isShopOpsKey(principal: Pick<ApiPrincipal, 'scopes'>): boolean {
  return principal.scopes.includes('job_cards:write');
}
