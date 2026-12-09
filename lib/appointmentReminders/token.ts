/** The link's secret. Only its hash is stored. Server-side only. */
import { createHash, randomBytes } from 'crypto';

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
