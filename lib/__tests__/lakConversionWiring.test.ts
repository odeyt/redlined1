/**
 * Wiring of the LAK box in the estimate and invoice screens.
 *
 * Those views are too large to render here (Supabase, store, portals), so this
 * reads their source. The behaviour itself is covered by
 * lakConversion.test.ts and components/__tests__/LakConversionBox.render.test.tsx.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const read = (p: string) => readFileSync(join(__dirname, '..', '..', p), 'utf8');
const estimates = read('features/estimates/EstimatesView.tsx');
const invoices = read('features/invoices/InvoicesView.tsx');

describe.each([
  ['EstimatesView', estimates],
  ['InvoicesView', invoices],
])('%s', (_name, src) => {
  it('no longer gates the LAK conversion on THB', () => {
    expect(src).not.toMatch(/cur\s*===\s*'THB'/);
    expect(src).not.toMatch(/displayCur\s*===\s*'THB'/);
    expect(src).not.toContain('LAK Rate (1 THB =)');
    expect(src).not.toContain('1 THB = ');
  });

  it('uses the shared box and per-currency rates, not its own localStorage key', () => {
    expect(src).toContain("from '@/components/LakConversionBox'");
    expect(src).toMatch(/useLakRates\(/);
    expect(src).not.toContain("'d1_lak_thb_rate'");
  });
});

describe('EstimatesView — total in LAK', () => {
  it('shows one combined LAK total (detail box + Preview line), both behind the D1-shop check', () => {
    expect(estimates).not.toContain('showsLakConversion(');
    const gates = estimates.match(/isD1Shop && needsLakTotal\(/g) ?? [];
    const preview = estimates.match(/!isD1Shop \|\| !needsLakTotal\(/g) ?? [];
    expect(gates.length + preview.length).toBe(2);
    expect(gates.length).toBe(1);
    expect(estimates).toContain('<LakTotalBox ');
  });

  it('looks up daily rates only on D1 shops with an estimate open', () => {
    expect(estimates).toContain('isD1Shop && selected');
    expect(estimates).toContain('useLakRates(lakDailyCurrencies)');
  });

  it('Preview shows the LAK total only once every currency has a rate', () => {
    expect(estimates).toContain('if (lakTotal === null) return null;');
  });
});

describe('InvoicesView — total in LAK', () => {
  it('shows one combined LAK total (detail box + print line), both behind the D1-shop check', () => {
    expect(invoices).not.toContain('showsLakConversion(');
    expect(invoices).not.toContain('<LakConversionBox ');
    expect((invoices.match(/isD1Shop && needsLakTotal\(/g) ?? []).length).toBe(1);
    expect((invoices.match(/!isD1Shop \|\| !needsLakTotal\(/g) ?? []).length).toBe(1);
    expect(invoices).toContain('<LakTotalBox ');
  });

  it('looks up daily rates only on D1 shops with an invoice open', () => {
    expect(invoices).toContain('isD1Shop && selected');
    expect(invoices).toContain('useLakRates(lakDailyCurrencies)');
  });

  it('print shows the LAK total only once every currency has a rate', () => {
    expect(invoices).toContain("if (lakTotal === null) return '';");
  });
});
