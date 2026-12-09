-- Appointment reminders with customer confirmation.
--
-- Additive only. Every shop starts OFF: a shop with no settings row, or with
-- enabled = false, is never emailed. See docs/appointment-reminders.md.
--
-- Not applied automatically. Rollback: 2026-12-09_appointment_reminders_rollback.sql

BEGIN;

-- Which customer record an appointment is for. `customer` stays the typed
-- name; reminders are only sent when both agree. No foreign key, so deleting a
-- customer is unaffected.
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS customer_id TEXT;

CREATE TABLE IF NOT EXISTS public.appointment_reminder_settings (
  shop_id    UUID PRIMARY KEY REFERENCES public.shops(id) ON DELETE CASCADE,
  enabled    BOOLEAN NOT NULL DEFAULT FALSE,
  lead_hours INTEGER NOT NULL DEFAULT 24 CHECK (lead_hours BETWEEN 1 AND 168),
  timezone   TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row per appointment slot. The unique key is what stops a second email;
-- moving the appointment makes a new slot, which gets its own reminder.
CREATE TABLE IF NOT EXISTS public.appointment_reminders (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id         UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  appointment_id  TEXT NOT NULL,
  appt_date       TEXT NOT NULL,
  appt_time       TEXT NOT NULL,
  token_hash      TEXT NOT NULL UNIQUE,
  status          TEXT NOT NULL CHECK (status IN ('claimed', 'sent', 'failed', 'uncertain')),
  claimed_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at         TIMESTAMPTZ,
  resend_email_id TEXT,
  last_error      TEXT,
  response        TEXT CHECK (response IN ('confirmed', 'reschedule_requested')),
  response_note   TEXT,
  responded_at    TIMESTAMPTZ,
  UNIQUE (appointment_id, appt_date, appt_time)
);

CREATE INDEX IF NOT EXISTS appointment_reminders_shop_date
  ON public.appointment_reminders (shop_id, appt_date);

ALTER TABLE public.appointment_reminder_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointment_reminders         ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS appointment_reminder_settings_select ON public.appointment_reminder_settings;
CREATE POLICY appointment_reminder_settings_select ON public.appointment_reminder_settings
  FOR SELECT TO authenticated
  USING (shop_id IN (SELECT su.shop_id FROM public.shop_users su WHERE su.user_id = auth.uid()));

DROP POLICY IF EXISTS appointment_reminder_settings_insert ON public.appointment_reminder_settings;
CREATE POLICY appointment_reminder_settings_insert ON public.appointment_reminder_settings
  FOR INSERT TO authenticated
  WITH CHECK (shop_id IN (SELECT su.shop_id FROM public.shop_users su
                          WHERE su.user_id = auth.uid() AND su.role IN ('owner', 'manager')));

DROP POLICY IF EXISTS appointment_reminder_settings_update ON public.appointment_reminder_settings;
CREATE POLICY appointment_reminder_settings_update ON public.appointment_reminder_settings
  FOR UPDATE TO authenticated
  USING (shop_id IN (SELECT su.shop_id FROM public.shop_users su
                     WHERE su.user_id = auth.uid() AND su.role IN ('owner', 'manager')))
  WITH CHECK (shop_id IN (SELECT su.shop_id FROM public.shop_users su
                          WHERE su.user_id = auth.uid() AND su.role IN ('owner', 'manager')));

-- Staff read reminder state; only the server (service role) writes it.
DROP POLICY IF EXISTS appointment_reminders_select ON public.appointment_reminders;
CREATE POLICY appointment_reminders_select ON public.appointment_reminders
  FOR SELECT TO authenticated
  USING (shop_id IN (SELECT su.shop_id FROM public.shop_users su WHERE su.user_id = auth.uid()));

REVOKE ALL ON public.appointment_reminder_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.appointment_reminders         FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.appointment_reminder_settings TO authenticated;
GRANT SELECT                 ON public.appointment_reminders         TO authenticated;
GRANT ALL ON public.appointment_reminder_settings TO service_role;
GRANT ALL ON public.appointment_reminders         TO service_role;

-- The feature flag, seeded OFF so it is listed in Settings → Feature Flags.
INSERT INTO public.feature_flags (flag_key, enabled, description)
VALUES ('appointment_reminders', false, 'Appointment reminder emails. Enable per shop for the pilot, not globally.')
ON CONFLICT DO NOTHING;

COMMIT;
