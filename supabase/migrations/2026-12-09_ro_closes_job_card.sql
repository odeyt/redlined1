-- Job card ⇄ repair order streamlining.
--
-- Owner asked 2026-12-09 how to streamline job cards vs repair orders and said
-- "Yes, streamline" to: the RO is the record of the work; finishing it closes
-- the job card. With the flag on:
--   * QA sign-off / "Convert to invoice" on an RO closes its job card, linking
--     the RO's invoice and drafting no second one;
--   * saving an RO copies its technicians to the job card;
--   * the job card's own Close button bills through its RO when it has one;
--   * Job Cards shows "Close job cards with finished ROs" for the backlog.
--
-- ADDITIVE ONLY. One feature-flag row, seeded OFF. No tables or data change.
-- (The clean-up button moves rows job_cards → closed_jobs through the same
-- closeJob() path the Close button has always used, and only when pressed.)
--
-- Rollback: 2026-12-09_ro_closes_job_card_rollback.sql
-- Safe to re-run: ON CONFLICT DO NOTHING.

BEGIN;

INSERT INTO feature_flags (flag_key, display_name, description, enabled, scope)
VALUES
  ('ro_closes_job_card', 'Finishing an RO closes its job card',
   'Repair Orders: QA sign-off or Convert to invoice closes the linked job card (linking the RO invoice, no second invoice). Saving an RO copies its technicians to the job card. Job Cards: Close bills through the RO; a button closes job cards whose RO is already finished.',
   false, 'global')
ON CONFLICT DO NOTHING;

COMMIT;

notify pgrst, 'reload schema';

SELECT 'ro_closes_job_card flag' AS item,
       CASE WHEN EXISTS (SELECT 1 FROM feature_flags WHERE flag_key = 'ro_closes_job_card')
            THEN 'ok' ELSE 'MISSING' END AS status;
