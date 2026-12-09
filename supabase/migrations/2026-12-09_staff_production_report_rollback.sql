-- Rollback for 2026-12-09_staff_production_report.sql.
--
-- FIRST, prefer the off switch: Settings → Feature Flags →
-- staff_production_report OFF. The tab disappears at once.
--
-- Removes only the staff_production_report flag rows. No business data is touched.

BEGIN;

DELETE FROM feature_flags WHERE flag_key = 'staff_production_report';

COMMIT;

notify pgrst, 'reload schema';
