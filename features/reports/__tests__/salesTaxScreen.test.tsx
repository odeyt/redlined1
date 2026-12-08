/** @jest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SalesTaxReport } from '../SalesTaxReport';
import { updateInvoice } from '@/services/invoiceService';

type Row = Record<string, unknown>;
let invoices: Row[] = [];
const shopFilters: string[][] = [];

jest.mock('@/services/invoiceService', () => ({ updateInvoice: jest.fn() }));
jest.mock('@/lib/shopStore', () => ({ getReportShopIds: (id: string) => [id] }));
jest.mock('@/lib/supabase', () => ({
  supabase: {
    from: () => {
      const filters: ((r: Row) => boolean)[] = [];
      const result = () => ({ data: invoices.filter(r => filters.every(f => f(r))), error: null });
      const q: Record<string, unknown> = {
        select: () => q,
        order: () => q,
        in: (col: string, ids: string[]) => { shopFilters.push(ids); filters.push(r => ids.includes(r[col] as string)); return q; },
        eq: (col: string, v: unknown) => { filters.push(r => r[col] === v); return q; },
        is: (col: string, v: unknown) => { filters.push(r => r[col] === v); return q; },
        gte: (col: string, v: string) => { filters.push(r => String(r[col]) >= v); return q; },
        lt: (col: string, v: string) => { filters.push(r => String(r[col]) < v); return q; },
        range: () => Promise.resolve(result()),
        maybeSingle: () => Promise.resolve({ data: result().data[0] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve(result()).then(ok),
      };
      return q;
    },
  },
}));

const save = jest.mocked(updateInvoice);
const now = new Date();
const paidThisMonth = new Date(now.getFullYear(), now.getMonth(), 15, 12).toISOString();

const base = {
  shop_id: 'shop-a', customer: 'Pat', status: 'Paid', paid_date: paidThisMonth,
  discount: 0, shop_supplies: 0, tax_rate: 0.1, currency: 'USD',
};

beforeEach(() => {
  jest.clearAllMocks();
  shopFilters.length = 0;
  invoices = [
    { ...base, number: 'INV-1', lines: [{ note: '', description: 'Brake pads', qty: 2, rate: 50 }] },
    { ...base, number: 'INV-OPEN', status: 'Sent', lines: [{ note: '', description: 'x', qty: 1, rate: 999 }] },
    { ...base, number: 'INV-OTHER-SHOP', shop_id: 'shop-b', lines: [] },
  ];
  save.mockImplementation(async (number, patch) => {
    invoices = invoices.map(r => (r.number === number ? { ...r, ...patch } : r));
  });
});
afterEach(cleanup);

it('shows only this shop’s paid invoices and saves a chosen line type', async () => {
  render(<SalesTaxReport shopId="shop-a" shopName="Test Shop" />);
  await screen.findByText('Total invoices closed: 1');
  expect(screen.getByText(/Parts and labor totals are incomplete/)).toBeTruthy();
  expect(screen.queryByText(/INV-OPEN|INV-OTHER-SHOP/)).toBeNull();
  expect(shopFilters.every(ids => ids.join() === 'shop-a')).toBe(true);

  fireEvent.change(screen.getByLabelText('Type of Brake pads on INV-1'), { target: { value: 'parts' } });
  await waitFor(() => expect(screen.queryByText(/incomplete/)).toBeNull());

  expect(save).toHaveBeenCalledWith('INV-1', {
    lines: [{ note: '', description: 'Brake pads', qty: 2, rate: 50, type: 'parts' }],
  });
  expect(screen.getAllByText('$110.00').length).toBeGreaterThan(0);
});

it('says so when the save changes nothing', async () => {
  save.mockResolvedValue(undefined);
  render(<SalesTaxReport shopId="shop-a" shopName="Test Shop" />);
  fireEvent.change(await screen.findByLabelText('Type of Brake pads on INV-1'), { target: { value: 'parts' } });
  await screen.findByText('INV-1 was not saved.');
});

it('opens a print view outside the app root', async () => {
  render(<SalesTaxReport shopId="shop-a" shopName="Test Shop" />);
  await screen.findByText('Total invoices closed: 1');
  fireEvent.click(screen.getByText('Print / Save PDF'));
  expect(document.body.querySelector(':scope > .print-overlay .print-content')).toBeTruthy();
});
