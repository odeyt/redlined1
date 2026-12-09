-- AI digital vehicle inspection, phase 1.
--
-- NOT APPLIED by the branch that adds this file. Do not run it against
-- production or staging until the owner applies it. The app does not execute
-- this file. Until it is applied:
--   * new share links are still created, without an expiry column
--   * links that have no expiry recorded keep working
--   * AI text stays hidden from the customer, because ai_reviewed_at cannot be set
--
-- Additive only. Three nullable columns, and one feature flag inserted OFF.
-- No existing row is updated. No inspection, photo, or voice file is deleted.
-- Checklist fields (voice path, transcript, AI draft, explanation, estimate
-- link) live inside inspections.items jsonb, so old inspections still load.
--
-- Retention: voice notes and photos are kept for as long as the inspection
-- exists. The app deletes those storage objects when the inspection row is
-- deleted. There is no time-based purge.
--
-- Rollback: 2026-12-10_ai_dvi_phase1_rollback.sql

BEGIN;

ALTER TABLE public.inspections
  ADD COLUMN IF NOT EXISTS share_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS ai_reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS ai_reviewed_by text;

COMMENT ON COLUMN public.inspections.share_expires_at IS
  'When the customer share link expires. Null means no expiry was recorded (links created before this column, or before the app could write it). Those links stay valid until staff revoke them by replacing the token.';

COMMENT ON COLUMN public.inspections.ai_reviewed_at IS
  'When a technician or advisor accepted the AI draft. Customer-facing AI text stays hidden until this is set.';

COMMENT ON COLUMN public.inspections.ai_reviewed_by IS
  'Who marked the AI draft reviewed. A display name, not a customer record.';

INSERT INTO feature_flags (flag_key, display_name, description, enabled, scope)
VALUES (
  'ai_dvi',
  'AI digital vehicle inspection',
  'D1 shops only. Drafts a plain-English status and explanation from one checklist item''s photo, voice transcript, and notes. Nothing AI-written is shown to the customer until a technician marks the report reviewed. Uses the shared monthly AI cap. Default off. English only.',
  false,
  'global'
)
ON CONFLICT DO NOTHING;

COMMIT;

NOTIFY pgrst, 'reload schema';
