import { NextRequest } from 'next/server';
import { SHOP_A, SHOP_B, TOKEN_A, adminAuthClient, createMemoryDb, type MemoryDb } from '../../__tests__/memoryDb';

let memberships: Array<{ shop_id: string; role: string }> = [{ shop_id: SHOP_A, role: 'technician' }];
let userDb: MemoryDb = createMemoryDb({});
let adminDb: MemoryDb = createMemoryDb({});
let serviceRoleReady = true;

jest.mock('@/lib/supabase-server', () => ({
  createServerSupabase: () => adminAuthClient(memberships),
}));

jest.mock('@/lib/supabaseServer', () => ({
  getUserScopedDb: () => userDb,
  getServiceRoleDb: () => (serviceRoleReady ? adminDb : null),
  getAdminDb: () => { throw new Error('inspection share must not fall back to the anon key'); },
  getServerDb: async () => { throw new Error('getServerDb must not bypass RLS'); },
}));

import { GET, POST } from '../route';

function inspection(id: string, shopId: string, shareToken: string | null, vin: string) {
  return {
    id, shop_id: shopId, share_token: shareToken, vin,
    inspection_number: id.toUpperCase(), vehicle: 'Hilux', mileage: 10,
    created_at: '2026-01-15T00:00:00.000Z', items: [], notes: '',
    customer_email: shopId === SHOP_A ? 'ada@shop-a.test' : 'bea@shop-b.test',
  };
}

function seed() {
  const rows = {
    shops: [
      { id: SHOP_A, name: 'Shop A Motors' },
      { id: SHOP_B, name: 'Shop B Motors' },
    ],
    shop_settings: [
      { shop_id: SHOP_A, phone: '111', address: '1 A Street', email: 'shop-a@example.com', logo_url: '' },
      { shop_id: SHOP_B, phone: '222', address: '2 B Street', email: 'shop-b@example.com', logo_url: '' },
    ],
    inspections: [
      inspection('ins-a', SHOP_A, null, 'VIN-SHOP-A'),
      inspection('ins-b', SHOP_B, 'public-token-shop-b', 'VIN-SHOP-B'),
    ],
  };
  userDb = createMemoryDb(rows);
  adminDb = createMemoryDb(rows);
}

function post(body: unknown, token?: string) {
  return new NextRequest('http://localhost/api/inspection-share', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

function row(id: string, db: MemoryDb = userDb) {
  return db.tables.inspections.find(item => item.id === id);
}

beforeEach(() => {
  memberships = [{ shop_id: SHOP_A, role: 'technician' }];
  serviceRoleReady = true;
  seed();
});

describe('POST /api/inspection-share shop isolation', () => {
  it('rejects a missing token and does not mint a link', async () => {
    const res = await POST(post({ inspectionId: 'ins-b', shopId: SHOP_B }));
    expect(res.status).toBe(401);
    expect(userDb.calls).toHaveLength(0);
    expect(row('ins-b')?.share_token).toBe('public-token-shop-b');
  });

  it('a shop A technician cannot read or mint shop B\'s share token', async () => {
    const res = await POST(post({ inspectionId: 'ins-b', shopId: SHOP_B }, TOKEN_A));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.token).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('public-token-shop-b');
    expect(JSON.stringify(body)).not.toContain('VIN-SHOP-B');
    expect(userDb.calls).toHaveLength(0);
    expect(row('ins-b')?.share_token).toBe('public-token-shop-b');
  });

  it('a shop A technician cannot mint a token for shop B\'s inspection via their own shop id', async () => {
    const res = await POST(post({ inspectionId: 'ins-b', shopId: SHOP_A }, TOKEN_A));
    expect(res.status).not.toBe(200);
    const body = await res.json();
    expect(body.token).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('VIN-SHOP-B');
    expect(row('ins-b')?.share_token).toBe('public-token-shop-b');
    expect(row('ins-a')?.share_token).toBeNull();
  });

  it('returns the existing token for an inspection in the caller\'s shop', async () => {
    userDb.tables.inspections[0].share_token = 'existing-shop-a';
    const res = await POST(post({ inspectionId: 'ins-a', shopId: SHOP_A }, TOKEN_A));
    expect(res.status).toBe(200);
    expect((await res.json()).token).toBe('existing-shop-a');
    expect(row('ins-b')?.share_token).toBe('public-token-shop-b');
  });

  it('mints a token for the caller\'s own inspection and leaves the other shop alone', async () => {
    const res = await POST(post({ inspectionId: 'ins-a', shopId: SHOP_A }, TOKEN_A));
    expect(res.status).toBe(200);
    const token = (await res.json()).token as string;
    expect(token.length).toBeGreaterThan(16);
    expect(row('ins-a')?.share_token).toBe(token);
    expect(row('ins-a')?.shop_id).toBe(SHOP_A);
    expect(row('ins-b')?.share_token).toBe('public-token-shop-b');
    const update = userDb.calls.find(call => call.op === 'update');
    expect(update?.filters).toEqual(expect.arrayContaining([
      { op: 'eq', col: 'id', val: 'ins-a' },
      { op: 'eq', col: 'shop_id', val: SHOP_A },
    ]));
  });

  it('refuses to mint a link when the service-role key is not configured', async () => {
    serviceRoleReady = false;
    const res = await POST(post({ inspectionId: 'ins-a', shopId: SHOP_A }, TOKEN_A));
    expect(res.status).toBe(503);
    expect(userDb.calls).toHaveLength(0);
    expect(row('ins-a')?.share_token).toBeNull();
  });
});

describe('GET /api/inspection-share public token', () => {
  it('loads a shared inspection with no session when the service role is configured', async () => {
    const res = await GET(new NextRequest('http://localhost/api/inspection-share?token=public-token-shop-b'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.inspection.id).toBe('ins-b');
    expect(body.inspection.vin).toBe('VIN-SHOP-B');
    expect(body.shopName).toBe('Shop B Motors');
    expect(userDb.calls).toHaveLength(0);
    const read = adminDb.calls.find(call => call.table === 'inspections' && call.op === 'select');
    expect(read?.filters).toEqual([{ op: 'eq', col: 'share_token', val: 'public-token-shop-b' }]);
  });

  it('does not open an inspection without its token', async () => {
    const missing = await GET(new NextRequest('http://localhost/api/inspection-share'));
    expect(missing.status).toBe(400);
    const unknown = await GET(new NextRequest('http://localhost/api/inspection-share?token=nope'));
    expect(unknown.status).toBe(404);
  });

  it('does not query as anon when the service-role key is missing', async () => {
    serviceRoleReady = false;
    const res = await GET(new NextRequest('http://localhost/api/inspection-share?token=public-token-shop-b'));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain('VIN-SHOP-B');
    expect(adminDb.calls).toHaveLength(0);
    expect(userDb.calls).toHaveLength(0);
  });

  it('keeps a link with no expiry, and hides AI text until the report is reviewed', async () => {
    const row = adminDb.tables.inspections[1];
    row.items = [{
      id: 'pads', category: 'Brakes', name: 'Front brake pads', status: 'Fail',
      notes: 'worn', photoUrl: '',
      transcript: 'SECRET TRANSCRIPT',
      aiDraft: { status: 'Fail', explanation: 'SECRET DRAFT' },
      explanation: 'The pads are worn down.',
      price: { amount: 9999, currency: 'USD' },
    }];
    const open = await GET(new NextRequest('http://localhost/api/inspection-share?token=public-token-shop-b'));
    expect(open.status).toBe(200);
    const hidden = JSON.stringify((await open.json()).inspection.items);
    expect(hidden).not.toMatch(/SECRET|9999/);
    expect(hidden).toContain('worn');

    row.ai_reviewed_at = '2026-12-10T00:00:00.000Z';
    const reviewed = await GET(new NextRequest('http://localhost/api/inspection-share?token=public-token-shop-b'));
    const shown = await reviewed.json();
    expect(shown.inspection.items[0].explanation).toBe('The pads are worn down.');
    expect(JSON.stringify(shown.inspection.items)).not.toMatch(/SECRET|9999/);
  });

  it('refuses an expired link and still serves one whose expiry has not been recorded', async () => {
    adminDb.tables.inspections[1].share_expires_at = '2020-01-01T00:00:00.000Z';
    const expired = await GET(new NextRequest('http://localhost/api/inspection-share?token=public-token-shop-b'));
    expect(expired.status).toBe(410);
    expect(JSON.stringify(await expired.json())).not.toContain('VIN-SHOP-B');

    adminDb.tables.inspections[1].share_expires_at = null;
    const open = await GET(new NextRequest('http://localhost/api/inspection-share?token=public-token-shop-b'));
    expect(open.status).toBe(200);
  });
});

describe('POST /api/inspection-share expiry and revoke', () => {
  it('does not put an expiry on a link that already exists', async () => {
    userDb.tables.inspections[0].share_token = 'existing-shop-a';
    const res = await POST(post({ inspectionId: 'ins-a', shopId: SHOP_A }, TOKEN_A));
    expect((await res.json()).token).toBe('existing-shop-a');
    expect(row('ins-a')?.share_expires_at).toBeUndefined();
    expect(userDb.calls.some(call => call.op === 'update')).toBe(false);
  });

  it('sets a 30 day expiry when it mints, and replaces the token when revoked', async () => {
    const minted = await POST(post({ inspectionId: 'ins-a', shopId: SHOP_A }, TOKEN_A));
    const first = await minted.json();
    expect(first.token.length).toBeGreaterThan(16);
    const expires = Date.parse(first.expiresAt);
    expect(expires).toBeGreaterThan(Date.now() + 29 * 24 * 60 * 60 * 1000);
    expect(expires).toBeLessThan(Date.now() + 31 * 24 * 60 * 60 * 1000);

    const revoked = await POST(post({ inspectionId: 'ins-a', shopId: SHOP_A, revoke: true }, TOKEN_A));
    const second = await revoked.json();
    expect(second.token).not.toBe(first.token);
    expect(row('ins-a')?.share_token).toBe(second.token);
  });
});
