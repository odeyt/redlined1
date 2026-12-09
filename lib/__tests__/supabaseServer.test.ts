/**
 * Inspection routes must be able to open a user-scoped client that stays on
 * the anon key, and a service-role client that refuses to fall back to anon.
 * getServerDb is unchanged: other routes still receive the service role when
 * that key is set.
 *
 * Env is read when the module loads, so each test resets the registry and
 * imports the client factory and this module again.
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

  it('keeps a user JWT on the anon key even when the service-role key is set', async () => {
    const { getUserScopedDb, createClient } = await load();
    getUserScopedDb('user-jwt');

    expect(createClient).toHaveBeenCalledTimes(1);
    const call = createClient.mock.calls[0];
    expect(call[0]).toBe('https://example.supabase.co');
    expect(call[1]).toBe('anon-key');
    expect(await call[2].accessToken()).toBe('user-jwt');
    expect(call[2].global.headers.Authorization).toBe('Bearer user-jwt');
  });

  it('refuses a user-scoped client with no token instead of upgrading privileges', async () => {
    const { getUserScopedDb, createClient } = await load();
    expect(() => getUserScopedDb('')).toThrow(/access token/);
    expect(createClient).not.toHaveBeenCalled();
  });

  it('getServiceRoleDb uses the service role and does not fall back to anon', async () => {
    const { getServiceRoleDb, createClient } = await load();
    expect(getServiceRoleDb()).toEqual({ tag: 'client' });
    expect(createClient).toHaveBeenCalledWith(
      'https://example.supabase.co',
      'service-role-key',
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
  });

  it('getServiceRoleDb returns null without building an anon client when the key is missing', async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const { getServiceRoleDb, createClient } = await load();
    expect(getServiceRoleDb()).toBeNull();
    expect(createClient).not.toHaveBeenCalled();
  });

  it('getServerDb still returns the service role when the key is set', async () => {
    const { getServerDb, createClient } = await load();
    await getServerDb('user-jwt');
    expect(createClient).toHaveBeenCalledWith('https://example.supabase.co', 'service-role-key');
  });

  it('getAdminDb still falls back to the anon key, which inspection routes must not use', async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const { getAdminDb, createClient } = await load();
    getAdminDb();
    expect(createClient).toHaveBeenCalledWith('https://example.supabase.co', 'anon-key');
  });
});
