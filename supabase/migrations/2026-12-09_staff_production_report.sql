-- Reports → Staff Production (read-only).
--
-- Owner asked 2026-12-09 for a report "for staff to see how they are
-- producing". Per technician, for the chosen month: ROs completed, billed vs
-- clocked hours, efficiency, labour and parts value per currency, average days
-- to finish, comebacks and open ROs. Reads existing repair_orders, job_cards,
-- closed_jobs and time_entries only.
--
-- ADDITIVE ONLY. One feature-flag row, seeded OFF. No tables or data change.
--
-- Rollback: 2026-12-09_staff_production_report_rollback.sql
-- Safe to re-run: ON CONFLICT DO NOTHING.

BEGIN;

INSERT INTO feature_flags (flag_key, display_name, description, enabled, scope)
VALUES
  ('staff_production_report', 'Staff Production report',
   'Reports: a Staff Production tab showing, per technician for the chosen period, ROs completed, billed and clocked hours, efficiency, labour and parts value, average days to finish, comebacks and open ROs. Read-only.',
   false, 'global')
ON CONFLICT DO NOTHING;

COMMIT;

notify pgrst, 'reload schema';

SELECT 'staff_production_report flag' AS item,
       CASE WHEN EXISTS (SELECT 1 FROM feature_flags WHERE flag_key = 'staff_production_report')
            THEN 'ok' ELSE 'MISSING' END AS status;
