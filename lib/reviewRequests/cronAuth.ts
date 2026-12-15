import { timingSafeEqual } from 'crypto';

/**
 * Vercel Cron sends `Authorization: Bearer $CRON_SECRET` when that env var
 * is set. Missing secret fails closed: the route is not callable until the
 * owner sets one. This does not read or print the secret.
 */
export function cronAuthorized(header: string | null, secret: string | undefined): boolean {
  const expectedSecret = (secret ?? '').trim();
  if (!expectedSecret) return false;
  const expected = Buffer.from(`Bearer ${expectedSecret}`);
  const given = Buffer.from((header ?? '').trim());
  if (expected.length !== given.length) return false;
  return timingSafeEqual(expected, given);
}
