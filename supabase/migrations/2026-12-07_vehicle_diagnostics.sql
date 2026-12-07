-- Vehicle diagnostic scans (store & show OBD-II scans against a vehicle).
--
-- A shop's local diagnostic tool (the standalone OBD-II / ELM327 scanner app)
-- finishes a scan and pushes the finished result to RedlineD1 through the
-- Machine API (an rl_live_ key, scope diagnostics:write). RedlineD1 stores the
-- scan against a vehicle and the staff vehicle screen shows it. That is the
-- whole feature: no AI, no live serial link from the server (Vercel serverless
-- cannot open a COM port on a shop's computer — the scanner does, locally, and
-- pushes the result).
--
-- ADDITIVE ONLY. One new table, one feature-flag row seeded OFF. No drops, no
-- data rewrites, no triggers, no pg_net, no changes to any existing table or
-- function. Nothing in the app reads this until the flag is turned on for a
-- shop, and the API route returns 404 while the flag is off (same as a route
-- that does not exist).
--
-- Tenancy & privacy:
--   * shop_id scopes every row. RLS lets a shop member SELECT only their own
--     shop's scans (same policy shape as ro_status_events).
--   * Staff read via the browser (authenticated) under RLS. Writes come only
--     from the Machine API as service_role — there is no INSERT/UPDATE/DELETE
--     policy for authenticated, so a scan can never be fabricated from a tab.
--   * VIN is stored, and VIN is shop-private: it lives in this shop-scoped
--     table only, never in a shared, public or cross-shop context.
--
-- Rollback: 2026-12-07_vehicle_diagnostics_rollback.sql (drops the table and
-- the flag row). The table holds only pushed scan history, so dropping it
-- loses that history and nothing else; no other object depends on it.
--
-- Safe to re-run: every statement is IF NOT EXISTS / OR REPLACE / ON CONFLICT.

BEGIN;

DO $guard$
BEGIN
  IF to_regclass('public.shops') IS NULL THEN
    RAISE EXCEPTION 'public.shops is missing. Nothing was changed.';
  END IF;
  IF to_regclass('public.shop_users') IS NULL THEN
    RAISE EXCEPTION 'public.shop_users is missing. Nothing was changed.';
  END IF;
  IF to_regclass('public.api_keys') IS NULL THEN
    RAISE EXCEPTION 'public.api_keys is missing. Nothing was changed.';
  END IF;
END
$guard$;

-- vehicle_id is TEXT and NOT a foreign key, deliberately: vehicle ids are text
-- in this schema and a scan is a denormalised record of what a device reported
-- at a moment in time — it should survive a vehicle being re-keyed or removed,
-- exactly as ro_status_events keeps repair_order_id without a join.
CREATE TABLE IF NOT EXISTS public.vehicle_diagnostic_scans (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id               UUID NOT NULL,
  vehicle_id            TEXT NOT NULL,
  -- Honest provenance. Never mix simulated and real data: the scanner tags
  -- each scan with where it came from, and that tag is stored verbatim.
  source                TEXT NOT NULL DEFAULT 'unknown'
    CONSTRAINT vehicle_diagnostic_scans_source_check
      CHECK (source IN ('elm327-usb', 'elm327-bluetooth', 'elm327-wifi', 'simulator', 'manual', 'unknown')),
  vin                   TEXT,
  protocol              TEXT,
  battery_voltage       NUMERIC,
  dtc_count             INTEGER NOT NULL DEFAULT 0
    CONSTRAINT vehicle_diagnostic_scans_dtc_count_check CHECK (dtc_count >= 0),
  -- [{ code, status, description }], decoded on the device (SAE J2012).
  dtcs                  JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- [{ pid, label, value, unit, dataSource }] — a snapshot of live values at
  -- scan time, each already tagged with its source by the scanner.
  live_snapshot         JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes                 TEXT,
  -- When the scan happened on the device (may differ from when it was pushed).
  scanned_at            TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Which API key pushed it. Never the secret; the key's row id only.
  created_by_api_key_id UUID REFERENCES public.api_keys(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS vehicle_diagnostic_scans_vehicle_idx
  ON public.vehicle_diagnostic_scans (shop_id, vehicle_id, created_at DESC);

COMMENT ON TABLE public.vehicle_diagnostic_scans IS
  'OBD-II scans pushed by a shop''s local scanner via the Machine API. Read by staff under RLS; written only by service_role. Behind the vehicle_diagnostics flag.';

ALTER TABLE public.vehicle_diagnostic_scans ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.vehicle_diagnostic_scans'::regclass) THEN
    RAISE EXCEPTION 'RLS did not enable on vehicle_diagnostic_scans';
  END IF;
END $$;

-- A shop member reads their own shop's scans. No INSERT/UPDATE/DELETE policy:
-- only the Machine API (service_role) writes, so staff cannot fabricate or
-- alter a scan from the browser.
DROP POLICY IF EXISTS vehicle_diagnostic_scans_select ON public.vehicle_diagnostic_scans;
CREATE POLICY vehicle_diagnostic_scans_select ON public.vehicle_diagnostic_scans
  FOR SELECT TO authenticated
  USING (shop_id IN (SELECT shop_id FROM public.shop_users WHERE user_id = auth.uid()));

REVOKE ALL ON public.vehicle_diagnostic_scans FROM PUBLIC, anon;
GRANT SELECT ON public.vehicle_diagnostic_scans TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vehicle_diagnostic_scans TO service_role;

-- Feature flag, seeded OFF. Gates the API route (404 while off) and the staff
-- panel (hidden while off). Turn on per shop with a shop-scoped row when ready.
INSERT INTO feature_flags (flag_key, display_name, description, enabled, scope)
VALUES
  ('vehicle_diagnostics', 'Vehicle diagnostics', 'Store and show OBD-II scans pushed from a shop''s local scanner via the Machine API. Read-only in the app; no AI.', false, 'global')
ON CONFLICT DO NOTHING;

COMMIT;

notify pgrst, 'reload schema';

-- ── Check after running (every row should say ok) ───────────────────────────

SELECT 'vehicle_diagnostic_scans table' AS item,
       CASE WHEN to_regclass('public.vehicle_diagnostic_scans') IS NOT NULL THEN 'ok' ELSE 'MISSING' END AS result
UNION ALL
SELECT 'RLS enabled',
       CASE WHEN (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.vehicle_diagnostic_scans'::regclass)
            THEN 'ok' ELSE 'OFF' END
UNION ALL
SELECT 'authenticated: SELECT only',
       CASE WHEN has_table_privilege('authenticated', 'public.vehicle_diagnostic_scans', 'SELECT')
             AND NOT has_table_privilege('authenticated', 'public.vehicle_diagnostic_scans', 'INSERT')
             AND NOT has_table_privilege('authenticated', 'public.vehicle_diagnostic_scans', 'UPDATE')
             AND NOT has_table_privilege('authenticated', 'public.vehicle_diagnostic_scans', 'DELETE')
            THEN 'ok' ELSE 'WRONG GRANTS' END
UNION ALL
SELECT 'anon: no access',
       CASE WHEN NOT has_table_privilege('anon', 'public.vehicle_diagnostic_scans', 'SELECT')
            THEN 'ok' ELSE 'LEAK' END
UNION ALL
SELECT 'vehicle_diagnostics flag is off',
       CASE WHEN EXISTS (SELECT 1 FROM feature_flags WHERE flag_key = 'vehicle_diagnostics' AND enabled = false)
             AND NOT EXISTS (SELECT 1 FROM feature_flags WHERE flag_key = 'vehicle_diagnostics' AND enabled = true)
            THEN 'ok' ELSE 'CHECK FLAG' END;
