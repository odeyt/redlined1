import { AMOUNT_KEYS, buildSalesTaxReport, closedDay, queryRange, salesTaxCsv, withLineType } from '../salesTax';
import { calculateTotals, mapInvoiceRow, type InvoiceLine } from '../../domain/invoiceMath';

const line = (over: Partial<InvoiceLine>): InvoiceLine => ({ note: '', description: 'x', qty: 1, rate: 0, ...over });

function row(number: string, over: Record<string, unknown> = {}) {
  return {
    number, customer: 'Pat', status: 'Paid', paid_date: '2026-11-15T12:00:00Z', created_at: '2026-11-01T12:00:00Z',
    discount: 0, shop_supplies: 0, tax_rate: 0.0635, currency: 'USD', lines: [], ...over,
  };
}

const A = row('INV-1', {
  lines: [line({ type: 'parts', qty: 2, rate: 45 }), line({ type: 'labor', qty: 1.5, rate: 100 })],
});
const B = row('INV-2', {
  paid_date: '2026-11-20T12:00:00Z',
  lines: [line({ type: 'parts', rate: 200 }), line({ type: 'labor', rate: 80 })],
});

describe('sales tax report', () => {
  it('matches a hand-checked sum, per invoice and in the summary', () => {
    // INV-1: parts 90 + labor 150 = 240; tax 240 × 6.35% = 15.24; total 255.24
    // INV-2: parts 200 + labor 80 = 280; tax 280 × 6.35% = 17.78; total 297.78
    const r = buildSalesTaxReport([A, B], '2026-11');
    expect(r.rows.map(x => [x.invoiceNumber, x.parts, x.labor, x.tax, x.total])).toEqual([
      ['INV-1', 90, 150, 15.24, 255.24],
      ['INV-2', 200, 80, 17.78, 297.78],
    ]);
    expect(r.invoiceCount).toBe(2);
    expect(r.summaries).toEqual([expect.objectContaining({
      currency: 'USD', invoiceCount: 2, parts: 290, labor: 230, tax: 33.02, total: 553.02,
    })]);
    for (const x of r.rows) expect(x.parts + x.labor + x.tax).toBeCloseTo(x.total, 2);
    for (const k of AMOUNT_KEYS) {
      expect(r.summaries[0][k]).toBeCloseTo(r.rows.reduce((t, x) => t + x[k], 0), 2);
    }
  });

  it('leaves out invoices that are not paid', () => {
    const others = ['Draft', 'Sent', 'Void'].map((status, i) => row(`INV-9${i}`, { status, lines: A.lines }));
    expect(buildSalesTaxReport([A, ...others], '2026-11').rows.map(x => x.invoiceNumber)).toEqual(['INV-1']);
  });

  it('places an invoice in the month it was paid, not the month it was created', () => {
    const late = row('INV-3', { created_at: '2026-11-28T12:00:00Z', paid_date: '2026-12-03T12:00:00Z', lines: A.lines });
    expect(buildSalesTaxReport([late], '2026-11').rows).toEqual([]);
    expect(buildSalesTaxReport([late], '2026-12').rows.map(x => x.invoiceNumber)).toEqual(['INV-3']);
  });

  it('applies discount and supplies before tax, matching the invoice itself', () => {
    const inv = row('INV-4', { discount: 20, shop_supplies: 5, lines: A.lines });
    const [r] = buildSalesTaxReport([inv], '2026-11').rows;
    const app = calculateTotals(mapInvoiceRow(inv));
    expect(r.total).toBeCloseTo(app.total, 2);
    expect(r.tax).toBeCloseTo(app.tax, 2);
    expect(r.parts + r.labor - r.discount + r.shopSupplies + r.tax).toBeCloseTo(r.total, 2);
  });

  it('never guesses a type from the description', () => {
    const inv = row('INV-5', { lines: [line({ description: 'Labor', rate: 50 }), line({ description: 'Parts', rate: 0 })] });
    const r = buildSalesTaxReport([inv], '2026-11');
    expect(r.rows[0]).toMatchObject({ labor: 0, parts: 0, unclassified: 50 });
    // The zero line has no money to classify.
    expect(r.toClassify[0].lines.map(l => l.index)).toEqual([0]);
  });

  it('keeps currencies apart and calculates no tax on a second currency', () => {
    const inv = row('INV-6', { lines: [line({ type: 'parts', rate: 100 }), line({ type: 'parts', rate: 500, currency: 'THB' })] });
    const r = buildSalesTaxReport([inv], '2026-11');
    expect(r.invoiceCount).toBe(1);
    expect(r.summaries.map(s => [s.currency, s.tax, s.total])).toEqual([['THB', 0, 500], ['USD', 6.35, 106.35]]);
  });

  it('flags an invoice whose tax rate is not stored', () => {
    expect(buildSalesTaxReport([row('INV-7', { tax_rate: null, lines: A.lines })], '2026-11').assumedTaxRate).toEqual(['INV-7']);
  });

  it('reads a date with no time as that day, and queries wider than the month', () => {
    expect(closedDay('2026-11-01')).toBe('2026-11-01');
    const { from, to } = queryRange('2026-11');
    expect(from < '2026-10-31').toBe(true);
    expect(to > '2026-12-02').toBe(true);
  });

  it('writes CSV rows and summary, escaping quotes and formulas', () => {
    const csv = salesTaxCsv(buildSalesTaxReport([{ ...A, customer: '=cmd "x"' }], '2026-11'), '2026-11', 'Shop');
    expect(csv).toContain(`"'=cmd ""x"""`);
    expect(csv).toContain('"INV-1"');
    expect(csv).toContain('"Total invoices closed","1"');
    expect(csv).toContain('"USD","1","90.00","150.00","0.00","0.00","0.00","0.00","15.24","255.24"');
  });
});

describe('withLineType', () => {
  const lines = [line({ description: 'Pads', qty: 2, rate: 45, cost: 20 }), line({ description: 'Fit', rate: 80 })];

  it('changes only the type of the chosen line', () => {
    expect(withLineType(lines, 0, lines[0], 'parts')).toEqual([{ ...lines[0], type: 'parts' }, lines[1]]);
  });

  it('refuses when the invoice changed underneath', () => {
    expect(withLineType(lines, 0, lines[1], 'parts')).toBeNull();
    expect(withLineType(lines, 5, lines[0], 'parts')).toBeNull();
  });
});
