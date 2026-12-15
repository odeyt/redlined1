/**
 * A shop's Google review link. HTTPS only, no credentials, no spaces.
 * Any https host is accepted so a g.page short link works. The settings
 * screen and the sender both use this, and the sender skips a shop whose
 * saved value does not pass.
 */
export function isGoogleReviewUrl(value: string | null | undefined): boolean {
  const v = (value ?? '').trim();
  if (v.length < 12 || v.length > 500) return false;
  if (!/^https:\/\/\S+$/.test(v)) return false;
  if (/[<>"'()\s]/.test(v)) return false;
  try {
    const url = new URL(v);
    if (url.protocol !== 'https:') return false;
    if (url.username || url.password) return false;
    if (!url.hostname.includes('.')) return false;
    return url.toString().startsWith('https://');
  } catch {
    return false;
  }
}
