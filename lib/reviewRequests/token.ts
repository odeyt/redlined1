import { randomBytes } from 'crypto';

/** 32 bytes, base64url, no padding. 256 bits, unguessable. */
export const UNSUBSCRIBE_TOKEN = /^[A-Za-z0-9_-]{43}$/;

export function newUnsubscribeToken(): string {
  return randomBytes(32).toString('base64url');
}

export function isUnsubscribeToken(value: string | null | undefined): boolean {
  return typeof value === 'string' && UNSUBSCRIBE_TOKEN.test(value);
}
