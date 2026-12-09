-- Stop the anon key from reading shared inspections.
--
-- inspections_public_share_read was added in supabase/migration_share_link_rls.sql:
--   FOR SELECT TO anon USING (share_token IS NOT NULL)
-- anon also has table-level privileges on public.inspections. With RLS enabled,
-- that policy lets anyone holding the public anon key list every inspection
-- that has a share link, without knowing the token.
--
-- Customer links do not use this policy when SUPABASE_SERVICE_ROLE_KEY is set.
-- GET /api/inspection-share and /api/inspection-approve read by share_token
-- with the service role, which bypasses RLS. This file does not change
-- inspections_shop_scoped (authenticated staff) or owner_isolation.
--
-- Not applied by this change. Do not run it against production or staging
-- until the owner applies it. The app does not execute this file.
--
-- Rollback (re-opens the leak; do not run without the owner's approval):
--   supabase/migrations/2026-12-10_drop_inspections_anon_share_read_rollback.sql

BEGIN;

DROP POLICY IF EXISTS "inspections_public_share_read" ON public.inspections;

-- Dropping the policy is enough to hide the rows while RLS stays on. Revoke
-- the table privileges as well, so a later permissive policy cannot reopen
-- the table to the anon key. authenticated and service_role keep their grants.
REVOKE ALL ON TABLE public.inspections FROM anon;

COMMIT;
