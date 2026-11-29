/**
 * shopDraftDefaults reads shop_settings.default_tax_rate and uses that
 * fraction as-is. The zero fallback applies only when the column is null
 * (or the row is missing), matching SHOP_PRICING_DEFAULTS.taxRate.
 */
import { shopDraftDefaults } from '../writes';
import type { ApiContext } from '../handler';

const SHOP = '11111111-1111-4111-8111-111111111111';

function ctxWithRate(defaultTaxRate: number | null | undefined, row: boolean): ApiContext {
  const db = {
    from(table: string) {
      if (table !== 'shop_settings') throw new Error(`unexpected table ${table}`);
      return {
        select(columns: string) {
          if (columns !== 'default_tax_rate') throw new Error(`unexpected columns ${columns}`);
          return {
            eq(column: string, value: string) {
              if (column !== 'shop_id' || value !== SHOP) throw new Error('unexpected filter');
              return {
                maybeSingle: async () => ({
                  data: row ? { default_tax_rate: defaultTaxRate } : null,
                }),
              };
            },
          };
        },
      };
    },
  };
  return { domain: { shopId: SHOP }, db } as unknown as ApiContext;
}

describe('shopDraftDefaults tax rate', () => {
  it('uses a non-null shop_settings.default_tax_rate as-is', async () => {
    await expect(shopDraftDefaults(ctxWithRate(0.07, true))).resolves.toMatchObject({ taxRate: 0.07 });
    await expect(shopDraftDefaults(ctxWithRate(0, true))).resolves.toMatchObject({ taxRate: 0 });
    await expect(shopDraftDefaults(ctxWithRate(0.0825, true))).resolves.toMatchObject({ taxRate: 0.0825 });
  });

  it('falls back to 0 when default_tax_rate is null', async () => {
    await expect(shopDraftDefaults(ctxWithRate(null, true))).resolves.toMatchObject({ taxRate: 0 });
  });

  it('falls back to 0 when the shop has no settings row', async () => {
    await expect(shopDraftDefaults(ctxWithRate(undefined, false))).resolves.toMatchObject({ taxRate: 0 });
  });
});
