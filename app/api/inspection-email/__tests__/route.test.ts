import { NextRequest } from 'next/server';
import { SHOP_A, SHOP_B, TOKEN_A, adminAuthClient, createMemoryDb, type MemoryDb } from '../../__tests__/memoryDb';

type SentMail = { to: string; html: string; subject: string };
const send = jest.fn<Promise<{ data: { id: string }; error: null }>, [SentMail]>();

let memberships: Array<{ shop_id: string; role: string }> = [{ shop_id: SHOP_A, role: 'technician' }];
let userDb: MemoryDb = createMemoryDb({});
let serviceRoleReady = true;

jest.mock('resend', () => ({
  Resend: jest.fn().mockImplementation(() => ({ emails: { send: (message: SentMail) => send(message) } })),
}));

jest.mock('@/lib/supabase-server', () => ({
  createServerSupabase: () => adminAuthClient(memberships),
}));

jest.mock('@/lib/supabaseServer', () => ({
  getUserScopedDb: () => userDb,
  getServiceRoleDb: () => (serviceRoleReady ? { configured: true } : null),
  getAdminDb: () => { throw new Error('inspection email must not use the anon key to read the report'); },
  getServerDb: async () => { throw new Error('getServerDb must not bypass RLS'); },
}));

import { POST } from '../route';

function inspection(id: string, shopId: string, email: string, vin: string) {
  return {
    id, shop_id: shopId, customer_email: email, inspection_number: id.toUpperCase(),
    vehicle: shopId === SHOP_A ? 'Hilux' : 'Civic', vin, mileage: 1200,
    created_at: '2026-01-15T00:00:00.000Z', items: [], notes: '', technician: 'Tech',
  };
}

function seed() {
  userDb = createMemoryDb({
    shops: [
      { id: SHOP_A, name: 'Shop A Motors' },
      { id: SHOP_B, name: 'Shop B Motors' },
    ],
    shop_settings: [
      { shop_id: SHOP_A, phone: '111', address: '1 A Street', logo_url: '' },
      { shop_id: SHOP_B, phone: '222', address: '2 B Street', logo_url: '' },
    ],
    inspections: [
      inspection('ins-a', SHOP_A, 'ada@shop-a.test', 'VIN-SHOP-A'),
      inspection('ins-b', SHOP_B, 'bea@shop-b.test', 'VIN-SHOP-B'),
    ],
  });
}

function post(body: unknown, token?: string) {
  return new NextRequest('http://localhost/api/inspection-email', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({ data: { id: 'email-1' }, error: null });
  memberships = [{ shop_id: SHOP_A, role: 'technician' }];
  serviceRoleReady = true;
  seed();
});

describe('POST /api/inspection-email shop isolation', () => {
  it('rejects a missing token before reading the inspection', async () => {
    const res = await POST(post({ inspectionId: 'ins-b', shopId: SHOP_B }));
    expect(res.status).toBe(401);
    expect(send).not.toHaveBeenCalled();
    expect(userDb.calls).toHaveLength(0);
  });

  it('a shop A technician cannot email shop B\'s inspection', async () => {
    const res = await POST(post({ inspectionId: 'ins-b', shopId: SHOP_B }, TOKEN_A));
    expect(res.status).toBe(403);
    expect(send).not.toHaveBeenCalled();
    expect(userDb.calls).toHaveLength(0);
    expect(JSON.stringify(await res.json())).not.toMatch(/VIN-SHOP-B|bea@shop-b/);
  });

  it('a shop A technician cannot email shop B\'s inspection under their own shop id', async () => {
    const res = await POST(post({ inspectionId: 'ins-b', shopId: SHOP_A }, TOKEN_A));
    expect(res.status).toBe(404);
    expect(send).not.toHaveBeenCalled();
  });

  it('emails shop A\'s inspection to the customer address stored on that row', async () => {
    const res = await POST(post({ inspectionId: 'ins-a', shopId: SHOP_A }, TOKEN_A));
    expect(res.status).toBe(200);
    expect((await res.json()).sentTo).toBe('ada@shop-a.test');
    const message = send.mock.calls[0][0];
    expect(message.to).toBe('ada@shop-a.test');
    expect(message.html).toContain('VIN-SHOP-A');
    expect(message.html).not.toContain('VIN-SHOP-B');
    expect(message.html).toContain('Shop A Motors');
  });

  it('does not email an AI draft or a made-up price before the report is reviewed', async () => {
    userDb.tables.inspections[0].items = [{
      id: 'pads', category: 'Brakes', name: 'Front brake pads', status: 'Fail',
      notes: 'worn', photoUrl: '',
      transcript: 'SECRET TRANSCRIPT',
      aiDraft: { explanation: 'SECRET DRAFT' },
      explanation: 'The pads are worn down.',
      price: { amount: 9999, currency: 'USD', description: 'Invented' },
    }];
    const hidden = await POST(post({ inspectionId: 'ins-a', shopId: SHOP_A }, TOKEN_A));
    expect(hidden.status).toBe(200);
    expect(send.mock.calls[0][0].html).not.toMatch(/SECRET|9999|Invented/);
    expect(send.mock.calls[0][0].html).toContain('worn');

    userDb.tables.inspections[0].ai_reviewed_at = '2026-12-10T00:00:00.000Z';
    const shown = await POST(post({ inspectionId: 'ins-a', shopId: SHOP_A }, TOKEN_A));
    expect(shown.status).toBe(200);
    expect(send.mock.calls[1][0].html).toContain('The pads are worn down.');
    expect(send.mock.calls[1][0].html).not.toMatch(/SECRET|9999/);
  });

  it('does not read or send when the service-role key is not configured', async () => {
    serviceRoleReady = false;
    const res = await POST(post({ inspectionId: 'ins-a', shopId: SHOP_A }, TOKEN_A));
    expect(res.status).toBe(503);
    expect(send).not.toHaveBeenCalled();
    expect(userDb.calls).toHaveLength(0);
  });
});
