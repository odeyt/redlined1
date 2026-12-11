/**
 * Tax rates are stored as fractions (6.35% is 0.0635) on shop_settings,
 * estimates and invoices, and typed and shown as percentages.
 *
 * Every conversion goes through here. Reported 2026-10-12 by a US shop with a
 * 6.35% sales tax: the invoice editor rounded it to 6% on edit, the estimate
 * editor to one decimal, and the emailed invoice divided the stored fraction
 * by 100 a second time, so $40.32 of tax arrived as cents.
 */

/** 0.0635 → 6.35. Rounded to 4 places so 0.07 reads 7, not 7.000000000000001. */
export function taxRateToPercent(rate: number | null | undefined): number {
  const r = Number(rate);
  if (!Number.isFinite(r)) return 0;
  return Math.round(r * 100 * 10_000) / 10_000;
}

/** 6.35 → 0.0635. */
export function percentToTaxRate(percent: number | null | undefined): number {
  const p = Number(percent);
  if (!Number.isFinite(p)) return 0;
  return Math.round(p * 10_000) / 1_000_000;
}

/** Label text for a stored rate: 0.0635 → "6.35", 0.08 → "8". */
export function formatTaxPercent(rate: number | null | undefined): string {
  return String(taxRateToPercent(rate));
}

/**
 * D1 Imports charges no tax on estimates or invoices (owner, 2026-12-11).
 * Every other shop uses the rate it set in Settings. A test keeps this list
 * the same as the D1 list in lib/api/writes.ts.
 */
export const TAX_FREE_SHOP_IDS: ReadonlySet<string> = new Set([
  '38d55fae-741b-4bac-b520-f96eed65bf38',
  '90b72748-bf01-4456-999f-f4ba48091606',
]);

export function isTaxFreeShop(shopId: string | null | undefined): boolean {
  return !!shopId && TAX_FREE_SHOP_IDS.has(shopId);
}

/**
 * The tax rate a NEW estimate or invoice gets: none for a tax-free shop,
 * otherwise the rate given. Not for reading saved documents: one already
 * issued with tax keeps the total the customer was given.
 */
export function newDocumentTaxRate(shopId: string | null | undefined, rate: number): number {
  return isTaxFreeShop(shopId) ? 0 : rate;
}

/** Tax on a taxable amount at a stored rate, to the cent. */
export function taxAmount(taxable: number, rate: number | null | undefined): number {
  const r = Number(rate);
  if (!Number.isFinite(r) || !Number.isFinite(taxable)) return 0;
  return Math.round(taxable * r * 100) / 100;
}
