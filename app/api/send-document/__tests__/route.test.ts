import { NextRequest } from 'next/server';
import { SHOP_A, SHOP_B, TOKEN_A, authCalls, adminAuthClient, createMemoryDb, type MemoryDb } from '../../__tests__/memoryDb';

type SentMail = { to: string; html: string; subject: string };
const send = jest.fn<Promise<{ data: { id: string }; error: null }>, [SentMail]>();

let memberships: Array<{ shop_id: string; role: string }> = [{ shop_id: SHOP_A, role: 'owner' }];
let userDb: MemoryDb = createMemoryDb({});
let adminDb: MemoryDb = createMemoryDb({});

jest.mock('resend', () => ({
  Resend: jest.fn().mockImplementation(() => ({ emails: { send: (message: SentMail) => send(message) } })),
}));

jest.mock('@/lib/supabase-server', () => ({
  createServerSupabase: () => adminAuthClient(memberships),
}));

jest.mock('@/lib/supabaseServer', () => ({
  getUserScopedDb: () => userDb,
  getAdminDb: () => adminDb,
  getServerDb: async () => { throw new Error('getServerDb must not bypass RLS'); },
}));

import { POST } from '../route';

const LINE = { description: 'Pads', qty: 1, rate: 40, currency: 'USD' };

function seed() {
  const rows = {
    shops: [
      { id: SHOP_A, name: 'Shop A Motors' },
      { id: SHOP_B, name: 'Shop B Motors' },
    ],
    shop_settings: [
      { shop_id: SHOP_A, company_name: 'Shop A Motors', address: '1 A Street', phone: '111', email: 'shop-a@example.com' },
      { shop_id: SHOP_B, company_name: 'Shop B Motors', address: '2 B Street', phone: '222', email: 'shop-b@example.com' },
    ],
    customers: [
      { id: 'cust-a', shop_id: SHOP_A, name: 'Ada', email: 'ada@shop-a.test' },
      { id: 'cust-b', shop_id: SHOP_B, name: 'Ada', email: 'bea@shop-b.test' },
    ],
    estimates: [
      {
        id: 'est-a', shop_id: SHOP_A, estimate_number: 'EST-A', customer_name: 'Ada', customer_id: 'cust-a',
        vehicle: 'Hilux', created_at: '2026-01-15T00:00:00.000Z', lines: [LINE], currency: 'USD',
        discount: 0, tax_rate: 0, notes: 'shop-a-only', status: 'Sent', valid_until: null,
      },
      {
        id: 'est-b', shop_id: SHOP_B, estimate_number: 'EST-B', customer_name: 'Bea', customer_id: 'cust-b',
        vehicle: 'Civic', created_at: '2026-01-15T00:00:00.000Z', lines: [LINE], currency: 'USD',
        discount: 0, tax_rate: 0, notes: 'shop-b-secret', status: 'Sent', valid_until: null,
      },
    ],
    invoices: [
      {
        number: 'INV-A', shop_id: SHOP_A, customer: 'Ada', customer_id: 'cust-a', vehicle: 'Hilux',
        created_at: '2026-01-15T00:00:00.000Z', lines: [LINE], currency: 'USD', discount: 0, tax_rate: 0,
        shop_supplies: 0, notes: '', status: 'Sent',
      },
      {
        number: 'INV-B', shop_id: SHOP_B, customer: 'Bea', customer_id: 'cust-b', vehicle: 'Civic',
        created_at: '2026-01-15T00:00:00.000Z', lines: [LINE], currency: 'USD', discount: 0, tax_rate: 0,
        shop_supplies: 0, notes: 'shop-b-invoice', status: 'Sent',
      },
    ],
  };
  userDb = createMemoryDb(rows);
  // Identity is read with the service role, but only after membership is checked,
  // and only for the three profile fields. Documents are not on this client.
  adminDb = createMemoryDb({ shop_settings: rows.shop_settings });
}

function post(body: unknown, token?: string) {
  return new NextRequest('http://localhost/api/send-document', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

function customer(id: string) {
  return userDb.tables.customers.find(row => row.id === id);
}

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({ data: { id: 'email-1' }, error: null });
  authCalls.length = 0;
  memberships = [{ shop_id: SHOP_A, role: 'owner' }];
  seed();
});

describe('POST /api/send-document shop isolation', () => {
  it('rejects a missing token before any shop data is read', async () => {
    const res = await POST(post({
      type: 'estimate', documentId: 'est-b', shopId: SHOP_B, email: 'attacker@evil.test',
    }));
    expect(res.status).toBe(401);
    expect(send).not.toHaveBeenCalled();
    expect(userDb.calls).toHaveLength(0);
    expect(authCalls).toHaveLength(0);
  });

  it('rejects an invalid token with 401 and sends nothing', async () => {
    const res = await POST(post({
      type: 'estimate', documentId: 'est-b', shopId: SHOP_B, email: 'attacker@evil.test',
    }, 'not-a-jwt'));
    expect(res.status).toBe(401);
    expect(send).not.toHaveBeenCalled();
    expect(userDb.calls).toHaveLength(0);
  });

  it('a shop A member cannot send shop B\'s estimate or invoice', async () => {
    const estimate = await POST(post({
      type: 'estimate', documentId: 'est-b', shopId: SHOP_B, email: 'attacker@evil.test',
    }, TOKEN_A));
    const invoice = await POST(post({
      type: 'invoice', documentId: 'INV-B', shopId: SHOP_B, email: 'attacker@evil.test',
    }, TOKEN_A));

    expect(estimate.status).toBe(403);
    expect(invoice.status).toBe(403);
    expect(send).not.toHaveBeenCalled();
    expect(userDb.calls).toHaveLength(0);
    expect(customer('cust-b')?.email).toBe('bea@shop-b.test');
    expect(JSON.stringify(await estimate.json())).not.toMatch(/shop-b-secret|EST-B|bea@shop-b/);
  });

  it('a shop A member cannot read shop B\'s document by passing their own shop id', async () => {
    const res = await POST(post({
      type: 'estimate', documentId: 'est-b', shopId: SHOP_A, email: 'attacker@evil.test',
      saveEmail: true, customerId: 'cust-b',
    }, TOKEN_A));
    expect(res.status).toBe(404);
    expect(send).not.toHaveBeenCalled();
    expect(customer('cust-b')?.email).toBe('bea@shop-b.test');
    const lookedUp = userDb.calls.find(call => call.table === 'estimates' && call.op === 'select');
    expect(lookedUp?.filters).toEqual(expect.arrayContaining([
      { op: 'eq', col: 'id', val: 'est-b' },
      { op: 'eq', col: 'shop_id', val: SHOP_A },
    ]));
  });

  it('sends the caller\'s own shop estimate, including to a one-off address', async () => {
    const res = await POST(post({
      type: 'estimate', documentId: 'est-a', shopId: SHOP_A, email: 'onetime@shop-a.test', isWatermarked: false,
    }, TOKEN_A));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.sentTo).toBe('onetime@shop-a.test');
    expect(send).toHaveBeenCalledTimes(1);
    const message = send.mock.calls[0][0];
    expect(message.to).toBe('onetime@shop-a.test');
    expect(message.html).toContain('EST-A');
    expect(message.html).not.toContain('EST-B');
    expect(message.html).not.toContain('shop-b-secret');
    expect(customer('cust-b')?.email).toBe('bea@shop-b.test');
  });

  it('sends the caller\'s own invoice', async () => {
    const res = await POST(post({
      type: 'invoice', documentId: 'INV-A', shopId: SHOP_A, email: 'ada@shop-a.test', isWatermarked: false,
    }, TOKEN_A));
    expect(res.status).toBe(200);
    expect(send.mock.calls[0][0].subject).toContain('INV-A');
  });

  it('saves a new address only onto a customer in this shop', async () => {
    const res = await POST(post({
      type: 'estimate', documentId: 'est-a', shopId: SHOP_A, email: 'new@shop-a.test',
      saveEmail: true, customerId: 'cust-a',
    }, TOKEN_A));
    expect(res.status).toBe(200);
    expect((await res.json()).emailSaved).toBe(true);
    expect(customer('cust-a')?.email).toBe('new@shop-a.test');
    expect(customer('cust-b')?.email).toBe('bea@shop-b.test');
  });

  it('does not rewrite another shop\'s customer by id or by the same name', async () => {
    const byId = await POST(post({
      type: 'estimate', documentId: 'est-a', shopId: SHOP_A, email: 'stolen@evil.test',
      saveEmail: true, customerId: 'cust-b',
    }, TOKEN_A));
    expect(byId.status).toBe(200);
    expect(customer('cust-b')?.email).toBe('bea@shop-b.test');

    userDb.tables.customers.push({ id: 'cust-a2', shop_id: SHOP_A, name: 'Ada', email: 'ada2@shop-a.test' });
    const byName = await POST(post({
      type: 'estimate', documentId: 'est-a', shopId: SHOP_A, email: 'renamed@shop-a.test',
      saveEmail: true, customerId: 'does-not-exist',
    }, TOKEN_A));
    expect(byName.status).toBe(200);
    expect(customer('cust-a')?.email).toBe('renamed@shop-a.test');
    expect(customer('cust-b')?.email).toBe('bea@shop-b.test');
  });
});
