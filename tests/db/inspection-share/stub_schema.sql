-- Throwaway stand-in for the inspections RLS this migration closes.
-- ONLY for tests/db/run-inspection-share-rls-tests.mjs. Never run elsewhere.
--
-- Reproduces the production shape that was read on 2026-12-10:
--   RLS enabled, not forced
--   inspections_public_share_read FOR SELECT TO anon USING (share_token IS NOT NULL)
--   inspections_shop_scoped FOR ALL TO authenticated via my_shop_ids()
--   owner_isolation FOR ALL TO public USING (owner_id = auth.uid())
--   anon, authenticated, and service_role each hold every table privilege
--
-- It does not reproduce the rest of the production schema.

CREATE SCHEMA IF NOT EXISTS auth;

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

CREATE ROLE anon NOLOGIN NOINHERIT;
CREATE ROLE authenticated NOLOGIN NOINHERIT;
CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;

GRANT anon TO postgres;
GRANT authenticated TO postgres;
GRANT service_role TO postgres;

CREATE TABLE public.shops (
  id   uuid PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE public.shop_users (
  shop_id uuid NOT NULL REFERENCES public.shops(id),
  user_id uuid NOT NULL,
  role    text NOT NULL,
  PRIMARY KEY (shop_id, user_id)
);

CREATE OR REPLACE FUNCTION public.my_shop_ids()
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT COALESCE(ARRAY(
    SELECT shop_id FROM public.shop_users WHERE user_id = auth.uid()
  ), '{}')
$$;

REVOKE ALL ON FUNCTION public.my_shop_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_shop_ids() TO authenticated;

CREATE TABLE public.inspections (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id    uuid NOT NULL REFERENCES public.shops(id),
  owner_id   uuid,
  share_token text,
  vin        text
);

ALTER TABLE public.inspections ENABLE ROW LEVEL SECURITY;

GRANT ALL ON TABLE public.inspections TO anon, authenticated, service_role;

CREATE POLICY "inspections_public_share_read"
  ON public.inspections
  FOR SELECT
  TO anon
  USING (share_token IS NOT NULL);

CREATE POLICY "inspections_shop_scoped"
  ON public.inspections
  FOR ALL
  TO authenticated
  USING (shop_id = ANY (public.my_shop_ids()))
  WITH CHECK (shop_id = ANY (public.my_shop_ids()));

CREATE POLICY "owner_isolation"
  ON public.inspections
  FOR ALL
  TO public
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

INSERT INTO public.shops (id, name) VALUES
  ('11111111-1111-4111-8111-111111111111', 'Shop A'),
  ('22222222-2222-4222-8222-222222222222', 'Shop B');

INSERT INTO public.shop_users (shop_id, user_id, role) VALUES
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'technician'),
  ('22222222-2222-4222-8222-222222222222', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'technician');

INSERT INTO public.inspections (shop_id, share_token, vin) VALUES
  ('11111111-1111-4111-8111-111111111111', 'token-a-shared', 'VIN-A'),
  ('11111111-1111-4111-8111-111111111111', NULL, 'VIN-A-UNSHARED'),
  ('22222222-2222-4222-8222-222222222222', 'token-b-shared', 'VIN-B');
