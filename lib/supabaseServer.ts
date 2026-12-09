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
 * Service-role client, or null when SUPABASE_SERVICE_ROLE_KEY is not set.
 * Never falls back to the anon key.
 *
 * Public inspection links use this. Those routes must stop when it returns
 * null. The anon key is not allowed to read inspections, so a fallback would
 * make every customer link 404 and would depend on a policy that listed
 * every shared inspection.
 */
export function getServiceRoleDb(): SupabaseClient | null {
  const svcKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? SUPA_SVC;
  if (!svcKey) return null;
  return createClient(SUPA_URL, svcKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Returns a service-role client (bypasses RLS) when the key is available,
 *  otherwise creates an anon client with the JWT in the Authorization header
 *  so Supabase treats the request as the authenticated user (satisfies RLS).
 *  Inspection share and email routes do not use this. They verify shop
 *  membership and then call getUserScopedDb. */
export async function getServerDb(jwt?: string): Promise<SupabaseClient> {
  if (SUPA_SVC) return createClient(SUPA_URL, SUPA_SVC);
  if (jwt) {
    return createClient(SUPA_URL, SUPA_ANON, {
      global: { headers: { Authorization: `Bearer ${jwt}` } },
    });
  }
  return createClient(SUPA_URL, SUPA_ANON);
}

/** Service-role client when the key is set; anon client when it is not.
 *  The anon fallback is not authorization. Inspection share and approve
 *  routes must use getServiceRoleDb() and stop when it returns null. */
export function getAdminDb(): SupabaseClient {
  // Read key at call time in case module loaded before env was injected
  const svcKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? SUPA_SVC;
  if (!svcKey) {
    console.error('[supabaseServer] SUPABASE_SERVICE_ROLE_KEY not set — using anon key, RLS will block queries');
  }
  return createClient(SUPA_URL, svcKey ?? SUPA_ANON);
}
