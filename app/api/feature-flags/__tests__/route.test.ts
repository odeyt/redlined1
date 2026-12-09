import { NextRequest } from 'next/server';

/**
 * How flags are evaluated for a shop, and how a toggle is saved.
 *
 * The caller's role comes from THEIR OWN membership in the shop the
 * `x-shop-id` header names, so the header cannot borrow someone else's role.
 * Who may see and change rows is the platform owner only: see
 * platformOnly.test.ts. The caller here is that platform owner.
 */

const USER = { id: 'user-owner', email: 'platform@example.test' };
process.env.PLATFORM_OWNER_EMAIL = USER.email;
// role by `${user_id}:${shop_id}`
const memberships: Record<string, string> = {
  'user-owner:shop-1': 'owner',
  'user-owner:shop-2': 'manager',
};
const lookups: { userId: string; shopId: string }[] = [];

jest.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => [], get: () => undefined }),
}));
jest.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: USER } }) },
    from: () => {
      const f: Record<string, string> = {};
      const chain = {
        select: () => chain,
        eq: (col: string, val: string) => { f[col] = val; return chain; },
        maybeSingle: async () => {
          lookups.push({ userId: f.user_id, shopId: f.shop_id });
          const role = memberships[`${f.user_id}:${f.shop_id}`];
          return { data: role ? { role } : null, error: null };
        },
      };
      return chain;
    },
  }),
}));

const mockInvalidate = jest.fn();
jest.mock('@/lib/featureFlags/featureFlagService', () => ({
  getFlags: async () => ({ intent_intake: true }),
  getAllFlagRows: async () => [{ id: 'f1', flag_key: 'intent_intake', enabled: true, scope: 'global' }],
  invalidateCache: (...a: unknown[]) => mockInvalidate(...a),
  getCurrentEnvironment: () => 'production',
}));
// Redline AI's evaluated value in this feed is the access decision (flag OR
// qualifying plan — lib/redline-ai/access), not the raw flag evaluation.
// Mocked so these tests stay about roles and rows; the decision itself is
// covered in lib/redline-ai/__tests__/access.test.ts.
const mockRedlineAiEnabled = jest.fn(async (..._args: unknown[]) => false);
jest.mock('@/lib/redline-ai/access', () => ({
  isRedlineAiEnabled: (...a: unknown[]) => mockRedlineAiEnabled(...a),
}));
// The real saveFlagRow runs against this: an update that finds the existing
// row. `upsert` throws, because ON CONFLICT cannot target the expression index
// that makes feature_flags unique — the bug that 500'd every toggle.
const mockUpdate = jest.fn();
jest.mock('@/lib/supabaseServer', () => ({
  getAdminDb: () => ({
    from: () => ({
      update: (payload: unknown) => {
        mockUpdate(payload);
        const q = { eq: () => q, is: () => q, select: async () => ({ data: [{ id: 'f1' }], error: null }) };
        return q;
      },
      insert: async () => ({ error: null }),
      upsert: () => { throw new Error('upsert used'); },
    }),
  }),
}));

import { GET } from '../route';
import { PATCH } from '../[key]/route';

function get(shopId?: string) {
  return new NextRequest('https://example.com/api/feature-flags', {
    headers: shopId ? { 'x-shop-id': shopId } : {},
  });
}
function patch(shopId?: string) {
  return new NextRequest('https://example.com/api/feature-flags/intent_intake', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', ...(shopId ? { 'x-shop-id': shopId } : {}) },
    body: JSON.stringify({ enabled: false, scope: 'global' }),
  });
}
const params = { params: Promise.resolve({ key: 'intent_intake' }) };

beforeEach(() => {
  lookups.length = 0;
  mockInvalidate.mockClear();
  mockUpdate.mockClear();
  mockRedlineAiEnabled.mockClear();
  mockRedlineAiEnabled.mockResolvedValue(false);
});

describe('GET /api/feature-flags', () => {
  it('gives the evaluated flags for the named shop', async () => {
    const json = await (await GET(get('shop-1'))).json();
    expect(json.rows).toHaveLength(1);
    // redline_ai is always present in the evaluated map: it carries the
    // access decision (here: no access), not just the raw flag rows.
    expect(json.flags).toEqual({ intent_intake: true, redline_ai: false });
    expect(lookups).toEqual([{ userId: 'user-owner', shopId: 'shop-1' }]);
  });

  it('reports redline_ai access from the access decision, not the flag rows', async () => {
    mockRedlineAiEnabled.mockResolvedValue(true);
    const json = await (await GET(get('shop-1'))).json();
    expect(json.flags.redline_ai).toBe(true);
    expect(mockRedlineAiEnabled).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-owner', shopId: 'shop-1', role: 'owner' }),
    );
  });

  it('without a shop, looks up no role', async () => {
    await GET(get());
    expect(lookups).toEqual([{ userId: 'user-owner', shopId: '' }]);
  });

  it('only ever reads the signed-in user\'s own membership', async () => {
    await GET(get('shop-someone-else-owns'));
    expect(lookups.every(l => l.userId === 'user-owner')).toBe(true);
  });
});

describe('PATCH /api/feature-flags/[key]', () => {
  it('saves a toggle and clears every shop\'s cache', async () => {
    const res = await PATCH(patch('shop-1'), params);
    expect(res.status).toBe(200);
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
    // No argument = all shops: a global flag applies to both locations.
    expect(mockInvalidate).toHaveBeenCalledWith();
  });
});
