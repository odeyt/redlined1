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
    expect(src).toContain('useLakRates()');
    expect(src).not.toContain("'d1_lak_thb_rate'");
  });

  it('keeps every LAK conversion behind the D1-shop check', () => {
    const gates = src.match(/isD1Shop && showsLakConversion\(/g) ?? [];
    const uses = src.match(/showsLakConversion\(/g) ?? [];
    expect(uses.length).toBeGreaterThan(0);
    expect(gates.length).toBe(uses.length);
  });
});

describe('EstimatesView', () => {
  it('converts only the main currency in the multi-currency detail and Preview', () => {
    const main = estimates.match(/isD1Shop && showsLakConversion\(cur\) && isMain/g) ?? [];
    expect(main.length).toBe(2); // detail box + Preview line
  });

  it('Preview shows a LAK line only when a rate is set', () => {
    const preview = estimates.match(/showsLakConversion\(cur\)(?: && isMain)? && lakRateFor\(cur\) > 0/g) ?? [];
    expect(preview.length).toBe(2); // grouped totals + empty-lines fallback
  });
});

describe('InvoicesView', () => {
  it('print equivalent needs a rate and names the actual currency', () => {
    expect(invoices).toContain('showsLakConversion(displayCur) && lakRateFor(displayCur) > 0');
    expect(invoices).toContain('(1 ${displayCur} = ${lakRateFor(displayCur)} LAK)');
  });
});
