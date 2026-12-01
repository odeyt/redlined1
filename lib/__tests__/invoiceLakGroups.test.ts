/**
 * invoiceLakGroups — the per-currency totals the invoice "Total in LAK" adds up.
 */
import { invoiceLakGroups, type InvoiceFull } from '../domain/invoiceMath';

function inv(over: Partial<InvoiceFull>): InvoiceFull {
  return {
    id: 'INV-1', invoiceNumber: 'INV-1', customerName: 'C', customerId: '', vehicle: '', jobCardId: '',
    status: 'Draft', lines: [], discount: 0, shopSupplies: 0, taxRate: 0, notes: '', dueDate: '',
    paidDate: null, createdAt: '', currency: 'USD', ...over,
  } as InvoiceFull;
}
const line = (qty: number, rate: number, currency?: string) => ({ description: 'x', qty, rate, currency } as InvoiceFull['lines'][number]);

describe('invoiceLakGroups', () => {
  it('base currency only: the full total (discount and tax applied)', () => {
    expect(invoiceLakGroups(inv({ lines: [line(1, 100)], discount: 10, taxRate: 0.1 })))
      .toEqual([{ currency: 'USD', total: 99 }]);
  });

  it('one foreign currency only: its effective total, like the Total row', () => {
    expect(invoiceLakGroups(inv({ lines: [line(2, 500, 'THB')], discount: 100 })))
      .toEqual([{ currency: 'THB', total: 900 }]);
  });

  it('mixed: base total plus each other currency subtotal', () => {
    expect(invoiceLakGroups(inv({ lines: [line(1, 100), line(1, 1000, 'THB'), line(1, 50000, 'LAK')] })))
      .toEqual([{ currency: 'USD', total: 100 }, { currency: 'THB', total: 1000 }, { currency: 'LAK', total: 50000 }]);
  });

  it('two foreign currencies and no base lines: both foreign subtotals', () => {
    expect(invoiceLakGroups(inv({ lines: [line(1, 1000, 'THB'), line(1, 10, 'EUR')] })))
      .toEqual([{ currency: 'THB', total: 1000 }, { currency: 'EUR', total: 10 }]);
  });

  it('no lines: a single zero base group', () => {
    expect(invoiceLakGroups(inv({}))).toEqual([{ currency: 'USD', total: 0 }]);
  });
});
