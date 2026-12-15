-- Google review requests.
--
-- FILE ONLY. Do not apply this to a live Supabase project until the owner
-- says so. Rollback: 2026-12-15_review_requests_rollback.sql
--
-- One row per finished repair order. The sender (service role only) writes it.
-- Staff can read their own shop's rows. anon has no grant and no policy.
--
-- Customers are loaded with select('*') in lib/domain/customers.ts, so the
-- unsubscribe token is NOT a customers column. It lives in
-- customer_email_unsubscribe_tokens, which signed-in clients cannot read.
-- email_opt_out_at stays on customers: it is a preference, not a credential.

BEGIN;

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS email_opt_out_at timestamptz;

COMMENT ON COLUMN public.customers.email_opt_out_at IS
  'When the customer opted out of review-request email. Null means they have not. Set only by the public unsubscribe route.';

ALTER TABLE public.shop_settings
  ADD COLUMN IF NOT EXISTS google_review_url text;

COMMENT ON COLUMN public.shop_settings.google_review_url IS
  'HTTPS link to this shop''s Google review page. Null means review emails are not sent for this shop.';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'shop_settings_google_review_url_https'
  ) THEN
    ALTER TABLE public.shop_settings
      ADD CONSTRAINT shop_settings_google_review_url_https
      CHECK (
        google_review_url IS NULL
        OR (
          char_length(google_review_url) BETWEEN 12 AND 500
          AND google_review_url ~ '^https://[^[:space:]]+$'
        )
      );
  END IF;
END $$;

-- One token per customer. Service role only: no authenticated policy.
CREATE TABLE IF NOT EXISTS public.customer_email_unsubscribe_tokens (
  customer_id text PRIMARY KEY REFERENCES public.customers(id) ON DELETE CASCADE,
  token       text NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.review_requests (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id          uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  repair_order_id  uuid NOT NULL UNIQUE REFERENCES public.repair_orders(id) ON DELETE CASCADE,
  customer_id      text REFERENCES public.customers(id) ON DELETE SET NULL,
  initial_sent_at  timestamptz,
  reminder_due_at  timestamptz,
  reminder_sent_at timestamptz,
  status           text NOT NULL DEFAULT 'pending',
  skip_reason      text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT review_requests_status_check CHECK (status IN (
    'pending', 'sent', 'reminded',
    'skipped_no_email', 'skipped_opt_out', 'skipped_reopened', 'failed'
  ))
);

COMMENT ON TABLE public.review_requests IS
  'One Google review email per repair order, plus at most one reminder three days later.';

-- FK columns are not indexed by default. repair_order_id is covered by UNIQUE.
CREATE INDEX IF NOT EXISTS review_requests_shop_id_idx
  ON public.review_requests (shop_id);

CREATE INDEX IF NOT EXISTS review_requests_customer_id_idx
  ON public.review_requests (customer_id);

CREATE INDEX IF NOT EXISTS review_requests_reminder_due_idx
  ON public.review_requests (shop_id, reminder_due_at)
  WHERE status = 'sent' AND reminder_sent_at IS NULL;

ALTER TABLE public.customer_email_unsubscribe_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_requests ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.review_requests'::regclass) THEN
    RAISE EXCEPTION 'RLS did not enable on review_requests';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.customer_email_unsubscribe_tokens'::regclass) THEN
    RAISE EXCEPTION 'RLS did not enable on customer_email_unsubscribe_tokens';
  END IF;
END $$;

-- Shop members can read request state. Same membership test as
-- appointment_reminders and ro_status_events. auth.uid() is wrapped so it
-- is evaluated once per query. No insert, update, or delete policy: the
-- sender uses the service role.
DROP POLICY IF EXISTS review_requests_select ON public.review_requests;
CREATE POLICY review_requests_select ON public.review_requests
  FOR SELECT TO authenticated
  USING (
    shop_id IN (
      SELECT su.shop_id FROM public.shop_users su
      WHERE su.user_id = (SELECT auth.uid())
    )
  );

-- No policies on the token table. RLS with zero policies denies anon and
-- authenticated. The service role bypasses RLS and is the only writer.

REVOKE ALL ON public.customer_email_unsubscribe_tokens FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.review_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.review_requests TO authenticated;
GRANT ALL ON public.customer_email_unsubscribe_tokens TO service_role;
GRANT ALL ON public.review_requests TO service_role;

-- Listed in Settings → Feature Flags. Off. A shop-scoped row turns on one
-- shop; leaving this global row off does not email every shop.
INSERT INTO public.feature_flags (flag_key, display_name, description, enabled, scope)
VALUES (
  'review_requests',
  'Google review requests',
  'One email and one reminder three days later, with the shop Google review link, after a repair order is finished. Enable per shop. Does not email older orders.',
  false,
  'global'
)
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
