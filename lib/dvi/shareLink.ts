/**
 * Customer inspection links.
 *
 * A new link expires 30 days after it is created. A link with no expiry
 * recorded (the column is null, or the migration has not been applied yet)
 * keeps working until a technician revokes it. Revoke replaces the token;
 * the old token no longer matches a row.
 *
 * Nothing here talks to a database except writeShareToken, and that falls
 * back to writing the token alone when share_expires_at does not exist yet.
 */

export const SHARE_LINK_TTL_DAYS = 30;
export const SHARE_LINK_TTL_MS = SHARE_LINK_TTL_DAYS * 24 * 60 * 60 * 1000;

export function shareExpiryFrom(now = new Date()): string {
  return new Date(now.getTime() + SHARE_LINK_TTL_MS).toISOString();
}

/** True only when an expiry was recorded and that instant has passed. */
export function shareLinkExpired(expiresAt: unknown, now = new Date()): boolean {
  if (typeof expiresAt !== 'string' || !expiresAt.trim()) return false;
  const t = Date.parse(expiresAt);
  if (Number.isNaN(t)) return false;
  return t <= now.getTime();
}

export function isMissingColumnError(
  error: { message?: string; code?: string } | null | undefined,
  column: string,
): boolean {
  if (!error) return false;
  const msg = `${error.message ?? ''}`.toLowerCase();
  const code = `${error.code ?? ''}`;
  const named = msg.includes(column.toLowerCase());
  if (!named) return false;
  return code === '42703' || code === 'PGRST204'
    || msg.includes('column') || msg.includes('schema cache') || msg.includes('could not find');
}

interface WriteResult { error: { message?: string; code?: string } | null }

/**
 * The slice of a Supabase client this needs. Typed loosely so the route can
 * pass the real client and tests can pass the in-memory one.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LooseDb = { from(table: string): any };

export async function writeShareToken(
  db: LooseDb,
  args: { id: string; shopId: string; token: string; expiresAt: string },
): Promise<{ error: { message?: string; code?: string } | null; expiresAt: string | null }> {
  const withExpiry: WriteResult = await db
    .from('inspections')
    .update({ share_token: args.token, share_expires_at: args.expiresAt })
    .eq('id', args.id)
    .eq('shop_id', args.shopId);
  if (!withExpiry.error) return { error: null, expiresAt: args.expiresAt };
  if (!isMissingColumnError(withExpiry.error, 'share_expires_at')) {
    return { error: withExpiry.error, expiresAt: null };
  }
  const plain: WriteResult = await db
    .from('inspections')
    .update({ share_token: args.token })
    .eq('id', args.id)
    .eq('shop_id', args.shopId);
  return { error: plain.error, expiresAt: null };
}
