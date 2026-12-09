-- Rollback for 2026-12-09_ro_closes_job_card.sql.
--
-- FIRST, prefer the off switch: Settings → Feature Flags → ro_closes_job_card
-- OFF. Job cards and ROs go back to closing separately at once.
--
-- Removes only the ro_closes_job_card flag rows. No business data is touched.
-- Job cards already closed while the flag was on stay closed (they are in
-- closed_jobs, exactly as if closed with the Close button).

BEGIN;

DELETE FROM feature_flags WHERE flag_key = 'ro_closes_job_card';

COMMIT;

notify pgrst, 'reload schema';
