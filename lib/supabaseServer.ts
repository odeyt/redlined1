import { createClient, SupabaseClient } from '@supabase/supabase-js';

const SUPA_URL  = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPA_ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const SUPA_SVC  = process.env.SUPABASE_SERVICE_ROLE_KEY;

const userClientAuth = {
  persistSession: false,
  autoRefreshToken: false,
  detectSessionInUrl: false,
} as const;

/**
 * Database client for a signed-in user. Uses the anon key and that user's
 * access token, so row-level security applies. Never the service-role key.
 *
 * Call only after the token has been verified with auth.getUser(). An empty
 * token throws rather than falling back to a privileged client.
 */
export function getUserScopedDb(jwt: string): SupabaseClient {
  if (!jwt) {
    throw new Error('getUserScopedDb requires a verified user access token');
  }
  return createClient(SUPA_URL, SUPA_ANON, {
    accessToken: async () => jwt,
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: userClientAuth,
  });
}

/**
 * User-scoped client when a JWT is present, otherwise the anon key.
 * Does not use the service-role key. Privileged reads belong in getAdminDb,
 * and only after a separate check (shop membership, or a public share token).
 */
export async function getServerDb(jwt?: string): Promise<SupabaseClient> {
  if (jwt) return getUserScopedDb(jwt);
  return createClient(SUPA_URL, SUPA_ANON, { auth: userClientAuth });
}

/** Always returns a service-role client (falls back to anon if key missing).
 *  For public/unauthenticated routes — requires a matching anon RLS policy. */
export function getAdminDb(): SupabaseClient {
  // Read key at call time in case module loaded before env was injected
  const svcKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? SUPA_SVC;
  if (!svcKey) {
    console.error('[supabaseServer] SUPABASE_SERVICE_ROLE_KEY not set — using anon key, RLS will block queries');
  }
  return createClient(SUPA_URL, svcKey ?? SUPA_ANON);
}
