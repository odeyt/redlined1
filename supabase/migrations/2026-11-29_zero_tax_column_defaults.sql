-- Zero the column defaults for tax rates.
--
-- New rows were inheriting a US sales-tax default when the insert omitted
-- the column: invoices.tax_rate was 0.0825 and shop_settings.default_tax_rate
-- was 0.08 (the value a new shop receives). RedlineD1 runs in Laos. There is
-- no rate that is right for an unknown shop, and the application already
-- opens estimate and invoice forms at 0.
--
-- ALTER COLUMN ... SET DEFAULT changes only what a future INSERT receives
-- when the column is omitted. Postgres does not rewrite existing rows.
-- This file contains no UPDATE.

BEGIN;

ALTER TABLE public.estimates ALTER COLUMN tax_rate SET DEFAULT 0;
ALTER TABLE public.invoices ALTER COLUMN tax_rate SET DEFAULT 0;
ALTER TABLE public.shop_settings ALTER COLUMN default_tax_rate SET DEFAULT 0;

COMMIT;
