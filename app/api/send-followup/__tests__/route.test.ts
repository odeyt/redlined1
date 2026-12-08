import { NextRequest } from 'next/server';
import { SHOP_A, SHOP_B, TOKEN_A, adminAuthClient, createMemoryDb, type MemoryDb } from '../../__tests__/memoryDb';

type SentMail = { to: string; html: string; subject: string };
const send = jest.fn<Promise<{ data: { id: string }; error: null }>, [SentMail]>();

let memberships: Array<{ shop_id: string; role: string }> = [{ shop_id: SHOP_A, role: 'advisor' }];
let userDb: MemoryDb = createMemoryDb({});

jest.mock('resend', () => ({
  Resend: jest.fn().mockImplementation(() => ({ emails: { send: (message: SentMail) => send(message) } })),
}));

jest.mock('@/lib/supabase-server', () => ({
  createServerSupabase: () => adminAuthClient(memberships),
}));

jest.mock('@/lib/supabaseServer', () => ({
  getUserScopedDb: () => userDb,
  getServerDb: async () => { throw new Error('getServerDb must not bypass RLS'); },
}));

import { POST } from '../route';

function seed() {
  userDb = createMemoryDb({
    shops: [
      { id: SHOP_A, name: 'Shop A Motors' },
      { id: SHOP_B, name: 'Shop B Motors' },
    ],
    shop_settings: [
      { shop_id: SHOP_A, phone: '111', address: '1 A Street', email: 'shop-a@example.com' },
      { shop_id: SHOP_B, phone: '222', address: '2 B Street', email: 'shop-b@example.com' },
    ],
    customers: [
      { id: 'cust-a', shop_id: SHOP_A, name: 'Ada A', email: 'ada@shop-a.test', follow_up: '' },
      { id: 'cust-b', shop_id: SHOP_B, name: 'Bea B', email: 'bea@shop-b.test', follow_up: '' },
    ],
  });
}

function post(body: unknown, token?: string) {
  return new NextRequest('http://localhost/api/send-followup', {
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
  memberships = [{ shop_id: SHOP_A, role: 'advisor' }];
  seed();
});

describe('POST /api/send-followup shop isolation', () => {
  it('rejects a missing token and does not send', async () => {
    const res = await POST(post({
      type: 'followup', customerId: 'cust-b', email: 'bea@shop-b.test', customerName: 'Bea', shopId: SHOP_B,
    }));
    expect(res.status).toBe(401);
    expect(send).not.toHaveBeenCalled();
    expect(userDb.calls).toHaveLength(0);
  });

  it('a shop A member cannot send or stamp shop B\'s customer', async () => {
    const res = await POST(post({
      type: 'followup', customerId: 'cust-b', email: 'attacker@evil.test', customerName: 'Bea', shopId: SHOP_B,
      extra: { note: 'leak' },
    }, TOKEN_A));
    expect(res.status).toBe(403);
    expect(send).not.toHaveBeenCalled();
    expect(userDb.calls).toHaveLength(0);
    expect(customer('cust-b')?.follow_up).toBe('');
  });

  it('a shop A member cannot address shop B\'s customer under their own shop id', async () => {
    const res = await POST(post({
      type: 'followup', customerId: 'cust-b', email: 'bea@shop-b.test', customerName: 'Bea', shopId: SHOP_A,
    }, TOKEN_A));
    expect(res.status).toBe(404);
    expect(send).not.toHaveBeenCalled();
    expect(customer('cust-b')?.follow_up).toBe('');
    expect(customer('cust-b')?.email).toBe('bea@shop-b.test');
  });

  it('refuses a recipient that is not the customer email on file', async () => {
    const res = await POST(post({
      type: 'followup', customerId: 'cust-a', email: 'attacker@evil.test', customerName: 'Ada', shopId: SHOP_A,
    }, TOKEN_A));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/email on file/i);
    expect(send).not.toHaveBeenCalled();
    expect(customer('cust-a')?.follow_up).toBe('');
  });

  it('sends a follow-up to the shop A customer email on file and stamps that row only', async () => {
    const res = await POST(post({
      type: 'followup', customerId: 'cust-a', email: 'Ada@shop-a.test', customerName: 'Ada A', shopId: SHOP_A,
    }, TOKEN_A));
    expect(res.status).toBe(200);
    expect((await res.json()).sentTo).toBe('ada@shop-a.test');
    const message = send.mock.calls[0][0];
    expect(message.to).toBe('ada@shop-a.test');
    expect(message.html).toContain('Shop A Motors');
    expect(message.html).not.toContain('Shop B Motors');
    expect(message.html).not.toContain('222');
    expect(customer('cust-a')?.follow_up).toBe('Follow-up sent just now');
    expect(customer('cust-b')?.follow_up).toBe('');
  });

  it('sends a reminder for the same shop without using a caller-chosen address', async () => {
    const res = await POST(post({
      type: 'reminder', customerId: 'cust-a', email: 'ada@shop-a.test', customerName: 'Ada A', shopId: SHOP_A,
      extra: { serviceType: 'Oil change', vehicle: 'Hilux', dueText: 'due soon' },
    }, TOKEN_A));
    expect(res.status).toBe(200);
    expect(send.mock.calls[0][0].to).toBe('ada@shop-a.test');
    expect(customer('cust-a')?.follow_up).toBe('');
  });
});
