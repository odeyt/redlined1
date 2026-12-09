-- Rolls back 2026-12-10_drop_inspections_anon_share_read.sql.
--
-- This restores the previous anon access and re-opens the leak: the anon key
-- can list every inspection whose share_token is set. Do not run it unless
-- the owner explicitly accepts that.
--
-- Grants restored are the ones anon held on public.inspections when this
-- migration was written (2026-12-10): SELECT, INSERT, UPDATE, DELETE,
-- TRUNCATE, REFERENCES, and TRIGGER. That is GRANT ALL on the table.
-- inspections_shop_scoped and owner_isolation are not modified.

BEGIN;

GRANT ALL ON TABLE public.inspections TO anon;

DROP POLICY IF EXISTS "inspections_public_share_read" ON public.inspections;
CREATE POLICY "inspections_public_share_read"
  ON public.inspections
  FOR SELECT
  TO anon
  USING (share_token IS NOT NULL);

COMMIT;
