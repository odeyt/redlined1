-- Laos Auto Parts inquiry sync feature flag — D1 Imports merged shop only.
-- Safe to re-run: INSERT ... ON CONFLICT DO NOTHING.
--
-- Gates services/laosInquirySync.ts (merged in PR #122): creating a parts
-- quotation that names a vehicle (or adding a vehicle to one) auto-creates
-- ONE inquiry in the Laos Auto Parts catalog admin. The service also checks
-- a hard-coded shop allowlist, so this flag can only ever take effect for
-- the D1 Imports merged shop.
--
-- Seeded ENABLED at the owner's request (2026-12-01) so the integration is
-- live as soon as the row exists. To turn the sync off: Settings → Feature
-- Flags → laos_inquiry_sync OFF, or delete this shop-scoped row.

DO $flag$
BEGIN
  IF to_regclass('public.feature_flags') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.shops WHERE id = '90b72748-bf01-4456-999f-f4ba48091606') THEN
    INSERT INTO public.feature_flags (flag_key, display_name, enabled, description, scope, shop_id)
    VALUES ('laos_inquiry_sync', 'Laos Inquiry Sync', true,
            'Auto-create a Laos Auto Parts catalog inquiry when a D1 parts quotation gets a vehicle — D1 Imports only.',
            'shop', '90b72748-bf01-4456-999f-f4ba48091606')
    ON CONFLICT DO NOTHING;
  END IF;
END
$flag$;
