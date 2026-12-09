-- Rollback for 2026-12-10_ai_dvi_phase1.sql.
--
-- NOT APPLIED by the branch that adds this file.
-- Drops only the three columns that migration added, and deletes the ai_dvi
-- flag row when it is still off. Does not delete inspections, items, photos,
-- voice files, share tokens, or ai_usage_events.
--
-- After this runs, links have no expiry column again (they keep working, the
-- same as links that never had an expiry), and AI text is hidden from
-- customers because the review timestamp is gone. The explanation text left
-- inside inspections.items is not shown by the customer report without that
-- timestamp.

BEGIN;

DELETE FROM feature_flags
WHERE flag_key = 'ai_dvi'
  AND scope = 'global'
  AND enabled = false
  AND shop_id IS NULL;

ALTER TABLE public.inspections
  DROP COLUMN IF EXISTS share_expires_at,
  DROP COLUMN IF EXISTS ai_reviewed_at,
  DROP COLUMN IF EXISTS ai_reviewed_by;

COMMIT;

NOTIFY pgrst, 'reload schema';
