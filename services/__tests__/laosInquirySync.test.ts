/**
 * RedlineD1 → Laos Auto Parts catalog inquiry sync.
 *
 * The rules these tests hold:
 *  - a quotation with no vehicle raises no inquiry (Odey's rule is "a
 *    vehicle added to a parts quotation");
 *  - only D1 Imports' merged shop can sync, whatever the flag says — no
 *    other tenant's quotations may land in D1's catalog;
 *  - the flag is fail-closed: off, missing or unreachable means no sync;
 *  - one inquiry per quotation, with every part line listed in the notes.
 */
const mockGetShopId = jest.fn();
const mockGetShopIds = jest.fn();

jest.mock('@/lib/shopStore', () => ({
  getShopId: (...a: unknown[]) => mockGetShopId(...a),
  getShopIds: (...a: unknown[]) => mockGetShopIds(...a),
}));

const mockSupabaseFrom = jest.fn();
jest.mock('@/lib/supabase', () => ({
  supabase: { from: (...a: unknown[]) => mockSupabaseFrom(...a) },
}));

import {
  buildLaosInquiryPayload,
  isLaosSyncShop,
  syncPartsEstimateToLaos,
  LAOS_INQUIRY_ENDPOINT,
} from '../laosInquirySync';
import { D1_MERGED_SHOP_ID } from '@/lib/whatsapp/config';
import type { PartsEstimate } from '../partsEstimateService';

function estimate(over: Partial<PartsEstimate> = {}): PartsEstimate {
  return {
    id: 'est-1',
    partName: 'Air filter',
    partNumber: '17801-0C040',
    quantity: 1,
    condition: 'New',
    lineItems: [{ partName: 'Air filter', partNumber: '17801-0C040', condition: 'New', quantity: 1, unitCost: 20 }],
    vendorName: '', vendorPhone: '', vendorEmail: '',
    unitCost: 20, totalCost: 20, coreCharge: 0,
    deposit: 0, depositCurrency: 'USD',
    status: 'Draft', quoteDate: '', validUntil: '',
    jobCardNumber: 'JC-100', repairOrderNumber: 'RO-200',
    vehicle: 'Toyota Camry #1234', customerName: 'Toun',
    notes: '', currency: 'USD', createdAt: '',
    ...over,
  };
}

/** A supabase query chain that resolves to the given rows. */
function chain(data: unknown[]) {
  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.eq = () => q;
  q.in = () => q;
  q.limit = () => Promise.resolve({ data, error: null });
  return q;
}

const fetchMock = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  mockGetShopId.mockReturnValue(D1_MERGED_SHOP_ID);
  mockGetShopIds.mockReturnValue([D1_MERGED_SHOP_ID]);
  mockSupabaseFrom.mockImplementation(() => chain([]));
  fetchMock.mockImplementation(async (url: string) => {
    if (url === '/api/feature-flags') {
      return { ok: true, json: async () => ({ flags: { laos_inquiry_sync: true } }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  });
  global.fetch = fetchMock as unknown as typeof fetch;
});

describe('buildLaosInquiryPayload', () => {
  it('returns null when the quotation names no vehicle', () => {
    expect(buildLaosInquiryPayload(estimate({ vehicle: '' }))).toBeNull();
    expect(buildLaosInquiryPayload(estimate({ vehicle: '   ' }))).toBeNull();
  });

  it('maps a single-line quotation, part number as the OEM reference', () => {
    const p = buildLaosInquiryPayload(estimate());
    expect(p).not.toBeNull();
    expect(p!.name).toBe('Toun');
    expect(p!.part).toBe('Air filter');
    expect(p!.oem).toBe('17801-0C040');
    expect(p!.vehicle).toBe('Toyota Camry #1234');
    expect(p!.qty).toBe(1);
    expect(p!.condition).toBe('New');
    expect(p!.notes).toContain('From RedlineD1 Parts Quotation · Job Card JC-100 · RO RO-200');
    expect(p!.notes).toContain('• Air filter · PN 17801-0C040 · Qty 1 · New');
  });

  it('lists every line in the notes for a multi-line quotation, with no single OEM', () => {
    const p = buildLaosInquiryPayload(estimate({
      partName: 'Air filter, Brake pads',
      quantity: 3,
      lineItems: [
        { partName: 'Air filter', partNumber: '17801-0C040', condition: 'New', quantity: 1, unitCost: 20 },
        { partName: 'Brake pads', partNumber: '', condition: 'OEM', quantity: 2, unitCost: 45 },
      ],
      notes: 'Customer wants genuine if available',
    }));
    expect(p!.part).toBe('Air filter, Brake pads');
    expect(p!.oem).toBe('');
    expect(p!.qty).toBe(3);
    expect(p!.notes).toContain('• Air filter · PN 17801-0C040 · Qty 1 · New');
    expect(p!.notes).toContain('• Brake pads · Qty 2 · OEM');
    expect(p!.notes).toContain('Quotation notes: Customer wants genuine if available');
  });

  it('prefers the enriched vehicle display, year, VIN and phone', () => {
    const p = buildLaosInquiryPayload(estimate(), {
      phone: '+856 20 5555 1234',
      vin: 'JTNBF46K573055767',
      year: '2007',
      vehicleDisplay: 'Toyota Camry',
    });
    expect(p!.vehicle).toBe('Toyota Camry');
    expect(p!.year).toBe('2007');
    expect(p!.vin).toBe('JTNBF46K573055767');
    expect(p!.phone).toBe('+856 20 5555 1234');
  });
});

describe('isLaosSyncShop', () => {
  it('allows only the D1 Imports merged shop', () => {
    expect(isLaosSyncShop(D1_MERGED_SHOP_ID)).toBe(true);
    expect(isLaosSyncShop('some-other-shop')).toBe(false);
    expect(isLaosSyncShop('')).toBe(false);
    expect(isLaosSyncShop(null)).toBe(false);
    expect(isLaosSyncShop(undefined)).toBe(false);
  });
});

describe('syncPartsEstimateToLaos', () => {
  it('posts the inquiry when the shop is allowlisted and the flag is on', async () => {
    await syncPartsEstimateToLaos(estimate());
    const post = fetchMock.mock.calls.find(c => c[0] === LAOS_INQUIRY_ENDPOINT);
    expect(post).toBeDefined();
    const body = JSON.parse(post![1].body as string);
    expect(body.part).toBe('Air filter');
    expect(body.vehicle).toBe('Toyota Camry #1234');
  });

  it('does not post for another tenant, even with the flag on', async () => {
    mockGetShopId.mockReturnValue('some-other-shop');
    await syncPartsEstimateToLaos(estimate());
    expect(fetchMock.mock.calls.find(c => c[0] === LAOS_INQUIRY_ENDPOINT)).toBeUndefined();
  });

  it('does not post when the flag is off or missing', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/feature-flags') {
        return { ok: true, json: async () => ({ flags: {} }) };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    });
    await syncPartsEstimateToLaos(estimate());
    expect(fetchMock.mock.calls.find(c => c[0] === LAOS_INQUIRY_ENDPOINT)).toBeUndefined();
  });

  it('does not post when the quotation has no vehicle', async () => {
    await syncPartsEstimateToLaos(estimate({ vehicle: '' }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never throws when the network fails', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    await expect(syncPartsEstimateToLaos(estimate())).resolves.toBeUndefined();
  });
});
