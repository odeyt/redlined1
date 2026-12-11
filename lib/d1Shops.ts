/**
 * The two D1 Imports shops, and the house rules that apply only to them.
 *
 * A test keeps this list the same as the one in lib/api/writes.ts.
 */
export const D1_SHOP_IDS: ReadonlySet<string> = new Set([
  '38d55fae-741b-4bac-b520-f96eed65bf38',
  '90b72748-bf01-4456-999f-f4ba48091606',
]);

export function isD1Shop(shopId: string | null | undefined): boolean {
  return !!shopId && D1_SHOP_IDS.has(shopId);
}

/** The currency a new document opens in: baht at D1 Imports, dollars everywhere else (owner, 2026-12-11). */
export function newDocumentCurrency(shopId: string | null | undefined): 'THB' | 'USD' {
  return isD1Shop(shopId) ? 'THB' : 'USD';
}
