/**
 * "≈ LAK Equivalent" — the Kip figure D1 shops show under a non-LAK total.
 *
 * Display only. The rate is typed by staff and kept in this browser's
 * localStorage, one rate per source currency:
 *   THB → d1_lak_thb_rate   (the original key — shops already have 690 saved)
 *   USD → d1_lak_usd_rate
 *   XXX → d1_lak_xxx_rate
 *
 * No saved rate means 0, and 0 means "show no equivalent". A rate is never
 * defaulted to 1. Nothing here fetches rates (lib/fx.ts is a separate feature),
 * and a converted amount is never added to any total.
 */

export const LAK = 'LAK';

/** Example rates shown as input placeholders. Hints only — never used as a rate. */
const PLACEHOLDER_RATES: Record<string, string> = {
  THB: '690',
  USD: '22574',
};

function normCode(currency: string | null | undefined): string {
  return typeof currency === 'string' ? currency.trim().toUpperCase() : '';
}

/** localStorage key for "1 <currency> = N LAK". */
export function lakRateStorageKey(currency: string): string {
  return `d1_lak_${normCode(currency).toLowerCase()}_rate`;
}

/** The conversion applies to every currency except LAK itself (and an unknown/blank one). */
export function showsLakConversion(currency: string | null | undefined): boolean {
  const c = normCode(currency);
  return c !== '' && c !== LAK;
}

/** A usable rate: finite and above zero. Anything else reads as 0 (no conversion). */
export function sanitizeLakRate(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

type RateStorage = Pick<Storage, 'getItem' | 'setItem'>;

function browserStorage(): RateStorage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null; // storage disabled (privacy mode) — behave as "no saved rate"
  }
}

/** The saved rate for one currency, or 0 when none is saved. */
export function readLakRate(currency: string, storage: RateStorage | null = browserStorage()): number {
  if (!storage || !showsLakConversion(currency)) return 0;
  try {
    return sanitizeLakRate(storage.getItem(lakRateStorageKey(currency)) ?? 0);
  } catch {
    return 0;
  }
}

/** Saves the rate for one currency, exactly as the THB box always has (String(v)). */
export function writeLakRate(currency: string, rate: number, storage: RateStorage | null = browserStorage()): void {
  if (!storage || !showsLakConversion(currency)) return;
  try {
    storage.setItem(lakRateStorageKey(currency), String(rate));
  } catch {
    // quota / disabled storage: the rate still applies for this page view
  }
}

/** round(total × rate), or null when there is no usable rate. */
export function lakEquivalent(total: number, rate: number): number | null {
  const r = sanitizeLakRate(rate);
  if (r === 0 || !Number.isFinite(total)) return null;
  return Math.round(total * r);
}

/** "16,661,566 LAK" — lo-LA grouping, no decimals. */
export function formatLak(amount: number): string {
  return `${new Intl.NumberFormat('lo-LA').format(amount)} LAK`;
}

export function lakRatePlaceholder(currency: string): string {
  const hint = PLACEHOLDER_RATES[normCode(currency)];
  return hint ? `e.g. ${hint}` : 'rate';
}
