-- Rolls back 2026-12-09_appointment_reminders.sql.
-- DESTRUCTIVE: drops reminder history and customer confirmations. Switch the
-- scheduled job off first, and get the owner's approval before running.

BEGIN;
DELETE FROM public.feature_flags WHERE flag_key = 'appointment_reminders';
DROP TABLE IF EXISTS public.appointment_reminders;
DROP TABLE IF EXISTS public.appointment_reminder_settings;
ALTER TABLE public.appointments DROP COLUMN IF EXISTS customer_id;
COMMIT;
