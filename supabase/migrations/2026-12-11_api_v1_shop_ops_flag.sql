-- API v1 shop operations (Hermes bot): the feature flag, seeded OFF.
--
-- ADDITIVE ONLY: one feature_flags row. No table, column or function changes.
-- Gates /api/v1/job-cards, /repair-orders and /payments, and every write by a
-- key holding job_cards:write. The code treats a missing row as off, so
-- nothing depends on this running first; it makes the flag visible in
-- Settings -> Feature Flags.
--
-- Safe to re-run. Undo: DELETE FROM feature_flags WHERE flag_key = 'api_v1_shop_ops';

INSERT INTO feature_flags (flag_key, display_name, description, enabled, scope)
VALUES
  ('api_v1_shop_ops', 'API v1 shop operations', 'Hermes bot: job card intake, repair order and payment reads. Off stops everything a Hermes key can change.', false, 'global')
ON CONFLICT DO NOTHING;
