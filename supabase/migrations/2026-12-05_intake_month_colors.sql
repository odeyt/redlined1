-- Intake-month colour coding (display only).
--
-- Owner asked 2026-12-05: colour code each vehicle by the month it came in.
-- Repair Orders (by opened date) and Job Cards (by check-in date) get a coloured
-- stripe, a month tag ("DEC") and a legend. One fixed colour per calendar month.
--
-- ADDITIVE ONLY. One feature-flag row, seeded OFF. No tables or data change.
--
-- Rollback: 2026-12-05_intake_month_colors_rollback.sql
-- Safe to re-run: ON CONFLICT DO NOTHING.

BEGIN;

INSERT INTO feature_flags (flag_key, display_name, description, enabled, scope)
VALUES
  ('intake_month_colors', 'Colour vehicles by intake month',
   'Repair Orders and Job Cards: each vehicle gets a coloured stripe and month tag for the month it came into the shop (RO opened date / job check-in date), with a legend. Display only.',
   false, 'global')
ON CONFLICT DO NOTHING;

COMMIT;

notify pgrst, 'reload schema';

SELECT 'intake_month_colors flag' AS item,
       CASE WHEN EXISTS (SELECT 1 FROM feature_flags WHERE flag_key = 'intake_month_colors')
            THEN 'ok' ELSE 'MISSING' END AS status;
