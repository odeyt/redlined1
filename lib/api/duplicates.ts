/**
 * Duplicate detection for API creates.
 *
 * Opt-in, with `?on_duplicate=return`: v1 promises not to change what an
 * existing call does, and a create that quietly returned somebody else's
 * record would do exactly that. Hermes always asks for it.
 *
 * Nothing is enforced in the database: production already holds duplicate VINs
 * and refusing them there would break records staff work with
 * (lib/domain/vehicles.ts). Two creates in the same instant can still both
 * succeed; callers search first, and this is the second check.
 */
import { ApiError } from './errors';
import { normalizeVin } from '@/lib/domain/vehicles';

/** Whether this create asked to be given the existing record instead. */
export function returnsDuplicates(url: URL): boolean {
  const v = url.searchParams.get('on_duplicate');
  if (v === null) return false;
  if (v !== 'return') throw new ApiError('VALIDATION_FAILED', { reason: 'on_duplicate must be "return".' });
  return true;
}

/**
 * A phone number reduced to what identifies it, or '' when it is too short to.
 *
 * `+856 20 5555 1234`, `020 5555 1234` and `20-5555-1234` are one phone. The
 * country code is dropped for Laos (856) and Thailand (66) only when written
 * as one, so a local number that happens to start with those digits survives.
 */
export function phoneKey(phone: string | null | undefined): string {
  const raw = (phone ?? '').trim();
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  const international = raw.startsWith('+') || raw.startsWith('00');
  if (digits.startsWith('856') && (international || digits.length >= 11)) digits = digits.slice(3);
  else if (digits.startsWith('66') && international) digits = digits.slice(2);
  digits = digits.replace(/^0+/, '');
  return digits.length >= 7 ? digits : '';
}

/** A plate reduced to its letters and digits (any script), upper-cased. */
export function plateKey(plate: string | null | undefined): string {
  return (plate ?? '').toUpperCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
}

export function findByPhone<T extends { phone: string }>(rows: readonly T[], phone: string): T | null {
  const key = phoneKey(phone);
  if (!key) return null;
  return rows.find(r => phoneKey(r.phone) === key) ?? null;
}

/** The vehicle with this VIN, preferring one already in the shop being written to. */
export function findByVin<T extends { vin: string; shopId: string }>(
  rows: readonly T[], vin: string, shopId: string,
): T | null {
  const key = normalizeVin(vin);
  if (!key) return null;
  const matches = rows.filter(r => normalizeVin(r.vin) === key);
  return matches.find(r => r.shopId === shopId) ?? matches[0] ?? null;
}
