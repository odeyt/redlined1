import { NextRequest } from 'next/server';
import { createMemoryDb, type MemoryDb } from '../../__tests__/memoryDb';

let serviceDb: MemoryDb | null = createMemoryDb({});

jest.mock('@/lib/supabaseServer', () => ({
  getServiceRoleDb: () => serviceDb,
  getAdminDb: () => { throw new Error('inspection approve must not fall back to the anon key'); },
}));

import { GET, POST } from '../route';

function seed() {
  serviceDb = createMemoryDb({
    inspections: [
      {
        id: 'ins-b',
        share_token: 'public-token-shop-b',
        status: 'Shared',
        customer_approval: null,
        vin: 'VIN-SHOP-B',
      },
    ],
  });
}

beforeEach(() => {
  seed();
});

describe('customer approval by share token', () => {
  it('loads the approval state for a valid token through the service role', async () => {
    const res = await GET(new NextRequest('http://localhost/api/inspection-approve?token=public-token-shop-b'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('Shared');
    expect(body.customerApproval).toBeNull();
    expect(serviceDb?.calls[0]?.filters).toEqual([
      { op: 'eq', col: 'share_token', val: 'public-token-shop-b' },
    ]);
  });

  it('saves a decision for that token', async () => {
    const res = await POST(new NextRequest('http://localhost/api/inspection-approve', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token: 'public-token-shop-b',
        approvedBy: 'Ada',
        approvedItems: ['brakes'],
        declinedItems: [],
      }),
    }));
    expect(res.status).toBe(200);
    expect((await res.json()).decision).toBe('approved');
    expect(serviceDb?.tables.inspections[0].status).toBe('Customer Approved');
  });

  it('does not query when the service-role key is missing', async () => {
    const db = serviceDb;
    serviceDb = null;
    const res = await GET(new NextRequest('http://localhost/api/inspection-approve?token=public-token-shop-b'));
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain('VIN-SHOP-B');
    expect(db?.calls).toHaveLength(0);
    expect(db?.tables.inspections[0].status).toBe('Shared');
  });
});
