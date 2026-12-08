-- Rollback for 2026-12-07_vehicle_diagnostics.sql.
--
-- Drops the scans table and removes the feature-flag row. The table holds only
-- pushed scan history; dropping it loses that history and nothing else (no
-- other object references it). Run only with the owner's approval.

BEGIN;

DROP TABLE IF EXISTS public.vehicle_diagnostic_scans;

DELETE FROM feature_flags WHERE flag_key = 'vehicle_diagnostics';

COMMIT;

notify pgrst, 'reload schema';

-- ── Check after running (every row should say ok) ───────────────────────────

SELECT 'vehicle_diagnostic_scans table gone' AS item,
       CASE WHEN to_regclass('public.vehicle_diagnostic_scans') IS NULL THEN 'ok' ELSE 'STILL PRESENT' END AS result
UNION ALL
SELECT 'vehicle_diagnostics flag gone',
       CASE WHEN NOT EXISTS (SELECT 1 FROM feature_flags WHERE flag_key = 'vehicle_diagnostics') THEN 'ok' ELSE 'STILL PRESENT' END;
