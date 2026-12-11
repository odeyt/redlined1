/**
 * Reported 2026-10-12 by a US shop with 6.35% sales tax: the rate would not
 * stick on estimates or invoices, and an emailed $635 invoice showed cents of
 * tax instead of $40.32.
 */
import fs from 'node:fs';
import path from 'node:path';
import { taxRateToPercent, percentToTaxRate, formatTaxPercent, taxAmount, newDocumentTaxRate } from '../taxRate';
import { D1_SHOP_IDS, newDocumentCurrency } from '../d1Shops';
import { sanitizeDecimal } from '@/components/DecimalInput';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

describe('tax rate conversions', () => {
  it('round-trips a two-decimal rate exactly', () => {
    expect(percentToTaxRate(6.35)).toBe(0.0635);
    expect(taxRateToPercent(0.0635)).toBe(6.35);
    expect(taxRateToPercent(percentToTaxRate(7.25))).toBe(7.25);
  });

  it('shows whole rates without float noise', () => {
    expect(taxRateToPercent(0.07)).toBe(7);
    expect(formatTaxPercent(0.07)).toBe('7');
    expect(formatTaxPercent(0.0635)).toBe('6.35');
  });

  it('treats missing or junk values as zero', () => {
    expect(taxRateToPercent(null)).toBe(0);
    expect(taxRateToPercent(undefined)).toBe(0);
    expect(percentToTaxRate(NaN)).toBe(0);
  });

  it('charges $40.32 on $635 at 6.35%', () => {
    expect(taxAmount(635, 0.0635)).toBe(40.32);
  });
});

describe('sanitizeDecimal', () => {
  it('keeps the decimal point while typing', () => {
    expect(sanitizeDecimal('6.')).toBe('6.');
    expect(sanitizeDecimal('6.35')).toBe('6.35');
  });

  it('drops letters and extra points', () => {
    expect(sanitizeDecimal('6.3.5%')).toBe('6.35');
    expect(sanitizeDecimal('$12.50')).toBe('12.50');
  });
});

describe('emailed estimates and invoices', () => {
  // Totals moved to lib/documents/emailTotals.ts (the screens' arithmetic) on
  // 2026-11-25, so mixed-currency documents total as the screens do.
  it('take their totals from the shared module, once per document type', () => {
    const src = read('app/api/send-document/route.ts');
    expect(src).not.toMatch(/taxRate\s*\/\s*100/);
    expect(src).toMatch(/estimateEmailTotals\(d\)/);
    expect(src).toMatch(/invoiceEmailTotals\(d\)/);
    expect(src).not.toMatch(/lines\.reduce\(\(s, l\) => s \+ l\.qty \* l\.rate/);
  });

  it('applies the stored fraction once, not divided by 100 again', async () => {
    const { invoiceEmailTotals } = await import('@/lib/documents/emailTotals');
    const t = invoiceEmailTotals({ currency: 'USD', tax_rate: 0.0635, discount: 0, shop_supplies: 0, lines: [{ qty: 1, rate: 635 }] });
    expect(t.tax).toBe(40.32);
    expect(read('lib/documents/emailTotals.ts')).not.toMatch(/tax_?rate[^\n]*\/\s*100\b/i);
  });
});

describe('the currency a new document opens in', () => {
  it('is baht at D1 Imports and dollars everywhere else', () => {
    for (const id of D1_SHOP_IDS) expect(newDocumentCurrency(id)).toBe('THB');
    expect(newDocumentCurrency('11111111-1111-4111-8111-111111111111')).toBe('USD');
    expect(newDocumentCurrency('')).toBe('USD');
  });

  it('is used by the invoice raised from a vehicle', () => {
    expect(read('features/vehicles/VehiclesView.tsx')).toMatch(/paidDate: null, currency: newDocumentCurrency\(getShopId\(\)\)/);
  });

  // An invoice started elsewhere (job card, header button) used to skip the
  // defaults: it opened in USD, with the customer box blank.
  it('reaches an invoice started from another page, through the same form as + New', () => {
    const src = read('features/invoices/InvoicesView.tsx');
    expect(src).toMatch(/if \(!p\?\.customerName && !p\?\.openNewForm\) return;\s+openNewForm\(/);
  });
});

describe('D1 Imports charges no tax', () => {
  const OTHER = '11111111-1111-4111-8111-111111111111';

  it('covers exactly the D1 shops', async () => {
    const { THB_DEFAULT_SHOP_IDS } = await import('@/lib/api/writes');
    expect([...D1_SHOP_IDS].sort()).toEqual([...THB_DEFAULT_SHOP_IDS].sort());
  });

  it('gives a new D1 document no tax and leaves every other shop its own rate', () => {
    for (const id of D1_SHOP_IDS) expect(newDocumentTaxRate(id, 0.08)).toBe(0);
    expect(newDocumentTaxRate(OTHER, 0.0635)).toBe(0.0635);
    expect(newDocumentTaxRate('', 0.08)).toBe(0.08);
  });

  // Both inserts, so repair orders, job cards, conversions and the API follow.
  it.each(['lib/domain/estimates.ts', 'lib/domain/invoices.ts'])('is applied where %s inserts', f => {
    expect(read(f)).toMatch(/tax_rate: newDocumentTaxRate\(context\.shopId, \w+\.taxRate\)/);
  });

  it('does not rewrite the tax on a saved document', () => {
    expect(read('lib/domain/estimates.ts')).toMatch(/payload\.tax_rate = updates\.taxRate;/);
    expect(read('lib/domain/invoices.ts')).toMatch(/payload\.tax_rate = updates\.taxRate;/);
    expect(read('lib/domain/invoiceMath.ts')).not.toMatch(/newDocumentTaxRate/);
  });
});

describe('new estimates and invoices', () => {
  it('start at the shop default tax rate from Settings', () => {
    expect(read('features/invoices/InvoicesView.tsx')).toMatch(/const taxRate = newDocumentTaxRate\(getShopId\(\), shopSettings\?\.defaultTaxRate \?\? 0\);/);
    expect(read('features/estimates/EstimatesView.tsx')).toMatch(/taxRate: newDocumentTaxRate\(getShopId\(\), shopSettings\?\.defaultTaxRate \?\? 0\) \}\);/);
  });

  it('keep the full rate when an invoice is edited', () => {
    const src = read('features/invoices/InvoicesView.tsx');
    expect(src).toMatch(/taxPct: taxRateToPercent\(inv\.taxRate\)/);
    expect(src).not.toMatch(/Math\.round\(\(inv\.taxRate \?\? 0\) \* 100\)/);
  });
});
