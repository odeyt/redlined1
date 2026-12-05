-- Rollback for 2026-12-05_intake_month_colors.sql.
--
-- FIRST, prefer the off switch: Settings → Feature Flags → intake_month_colors
-- OFF. The colours disappear at once.
--
-- Removes only the intake_month_colors flag rows. No business data is touched.

BEGIN;

DELETE FROM feature_flags WHERE flag_key = 'intake_month_colors';

COMMIT;

notify pgrst, 'reload schema';
