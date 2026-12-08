/**
 * getServerDb used to return the service-role client whenever
 * SUPABASE_SERVICE_ROLE_KEY was set, and it ignored the caller's JWT.
 * That bypassed row-level security for every route that asked for a user client.
 *
 * Env is read when the module loads, so each test resets the registry and
 * imports both the client factory and this module again. The factory from a
 * static import would be a different jest.fn() than the one the reloaded
 * module calls.
 */
jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({ tag: 'client' })),
}));

describe('server supabase clients', () => {
  beforeEach(() => {
    jest.resetModules();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
  });

  async function load() {
    const { createClient } = await import('@supabase/supabase-js');
    const server = await import('../supabaseServer');
    return { createClient: createClient as jest.Mock, ...server };
  }

  it('keeps a supplied user JWT on the anon key even when the service-role key is set', async () => {
    const { getServerDb, getUserScopedDb, createClient } = await load();
    await getServerDb('user-jwt');
    getUserScopedDb('user-jwt');

    expect(createClient.mock.calls.length).toBeGreaterThanOrEqual(2);
    for (const call of createClient.mock.calls) {
      expect(call[0]).toBe('https://example.supabase.co');
      expect(call[1]).toBe('anon-key');
      const token = await call[2].accessToken();
      expect(token).toBe('user-jwt');
      expect(call[2].global.headers.Authorization).toBe('Bearer user-jwt');
    }
  });

  it('does not fall back to the service role when no JWT is supplied', async () => {
    const { getServerDb, createClient } = await load();
    await getServerDb();
    expect(createClient).toHaveBeenCalledTimes(1);
    expect(createClient.mock.calls[0][1]).toBe('anon-key');
    expect(createClient.mock.calls[0][2].accessToken).toBeUndefined();
  });

  it('refuses a user-scoped client with no token instead of upgrading privileges', async () => {
    const { getUserScopedDb, createClient } = await load();
    expect(() => getUserScopedDb('')).toThrow(/access token/);
    expect(createClient).not.toHaveBeenCalled();
  });

  it('getAdminDb still uses the service role for callers that have a separate authorization check', async () => {
    const { getAdminDb, createClient } = await load();
    getAdminDb();
    expect(createClient).toHaveBeenCalledWith('https://example.supabase.co', 'service-role-key');
  });
});
