-- Rolls back 2026-12-15_review_requests.sql.
--
-- DESTRUCTIVE. Drops review-request history and customer email opt-out
-- timestamps. Stop the scheduled job first. Get the owner's approval before
-- running. Do not run this against production without that approval.

BEGIN;

DELETE FROM public.feature_flags WHERE flag_key = 'review_requests';

DROP TABLE IF EXISTS public.review_requests;
DROP TABLE IF EXISTS public.customer_email_unsubscribe_tokens;

ALTER TABLE public.shop_settings DROP CONSTRAINT IF EXISTS shop_settings_google_review_url_https;
ALTER TABLE public.shop_settings DROP COLUMN IF EXISTS google_review_url;

ALTER TABLE public.customers DROP COLUMN IF EXISTS email_opt_out_at;

NOTIFY pgrst, 'reload schema';

COMMIT;
