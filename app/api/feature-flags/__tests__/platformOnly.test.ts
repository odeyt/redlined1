/**
 * Feature flags belong to the platform, not to a tenant. A flag row can apply
 * to every shop, and some grant pilot or paid features, so owning a shop is
 * not enough to read the rows or change any of them.
 */
import { NextRequest } from 'next/server';

let email = 'tenant@example.test';
const mockWrite = jest.fn();

jest.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [], get: () => undefined }) }));
// The caller is always the owner of their own shop.
jest.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'u1', email } } }) },
    from: () => {
      const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: { role: 'owner' }, error: null }) };
      return chain;
    },
  }),
}));
jest.mock('@/lib/featureFlags/featureFlagService', () => ({
  getFlags: async () => ({ some_flag: false }),
  getAllFlagRows: async () => [{ id: 'f1', flag_key: 'some_flag', enabled: false, scope: 'global' }],
  invalidateCache: () => {},
  getCurrentEnvironment: () => 'production',
}));
jest.mock('@/lib/redline-ai/access', () => ({ isRedlineAiEnabled: async () => false }));
jest.mock('@/lib/supabaseServer', () => ({
  getAdminDb: () => ({
    from: () => {
      const q = { eq: () => q, is: () => q, select: async () => ({ data: [{ id: 'f1' }], error: null }), then: (ok: (v: unknown) => unknown) => ok({ error: null }) };
      return {
        update: () => { mockWrite('update'); return q; },
        delete: () => { mockWrite('delete'); return q; },
        insert: async () => { mockWrite('insert'); return { error: null }; },
      };
    },
  }),
}));

import { GET, POST } from '../route';
import { DELETE, PATCH } from '../[key]/route';

const request = (method: string, body?: unknown) => new NextRequest('https://example.test/api/feature-flags/some_flag', {
  method,
  headers: { 'content-type': 'application/json', 'x-shop-id': 'own-shop' },
  ...(body ? { body: JSON.stringify(body) } : {}),
});
const params = { params: Promise.resolve({ key: 'some_flag' }) };

const writes: [string, Record<string, unknown>][] = [
  ['global', { scope: 'global' }],
  ['environment', { scope: 'environment', environment: 'production' }],
  ['another shop', { scope: 'shop', shop_id: 'other-shop' }],
  ['their own shop', { scope: 'shop', shop_id: 'own-shop' }],
  ['a role', { scope: 'role', role: 'owner' }],
  ['a user', { scope: 'user', user_id: 'u1' }],
];

const original = process.env.PLATFORM_OWNER_EMAIL;
beforeEach(() => {
  process.env.PLATFORM_OWNER_EMAIL = 'platform@example.test';
  email = 'tenant@example.test';
  mockWrite.mockClear();
});
afterAll(() => { process.env.PLATFORM_OWNER_EMAIL = original; });

describe('a shop owner who is not the platform owner', () => {
  it.each(writes)('cannot change a %s flag', async (_name, scope) => {
    const body = { flag_key: 'some_flag', enabled: true, ...scope };
    expect((await PATCH(request('PATCH', body), params)).status).toBe(403);
    expect((await POST(request('POST', body))).status).toBe(403);
    expect((await DELETE(request('DELETE', body), params)).status).toBe(403);
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it('gets evaluated flags but no rows', async () => {
    const json = await (await GET(request('GET'))).json();
    expect(json.flags).toMatchObject({ some_flag: false });
    expect(json.rows).toBeUndefined();
  });

  it('is refused when no platform owner is configured', async () => {
    delete process.env.PLATFORM_OWNER_EMAIL;
    expect((await PATCH(request('PATCH', { enabled: true }), params)).status).toBe(403);
    expect(mockWrite).not.toHaveBeenCalled();
  });
});

describe('the platform owner', () => {
  beforeEach(() => { email = 'Platform@example.test'; });

  it.each(writes)('can change a %s flag', async (_name, scope) => {
    const body = { flag_key: 'some_flag', enabled: true, ...scope };
    expect((await PATCH(request('PATCH', body), params)).status).toBe(200);
    expect((await POST(request('POST', body))).status).toBe(200);
    expect((await DELETE(request('DELETE', body), params)).status).toBe(200);
  });

  it('gets the rows', async () => {
    expect((await (await GET(request('GET'))).json()).rows).toHaveLength(1);
  });
});
