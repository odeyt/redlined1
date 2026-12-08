# Appointment reminders

Email only. A customer gets one reminder per appointment time, with a link to
confirm or ask to reschedule. A request never moves the appointment.

## Who gets one

- The `appointment_reminders` feature flag is on for the shop. Off by default.
- The shop has reminders on (Settings → Appointment reminders). Off by default.
- The appointment is linked to a customer record that has an email. Bookings
  saved before this feature, or made through intake or the API, are not linked:
  open and save them in Appointments to link them.
- Not checked in, and no job card yet. Removed appointments are never sent.
- The shop has a time zone: set on the reminders panel, or a US state in the
  shop address.

## Turning it on

1. Apply `supabase/migrations/2026-12-09_appointment_reminders.sql`.
2. Check the sending domain is verified in Resend.
3. Set the repository variables `NEXT_PUBLIC_SITE_URL` and
   `APPOINTMENT_REMINDERS_FROM_ADDRESS`, and the secret `RESEND_API_KEY`.
4. Turn the feature flag on for the pilot shop only (SQL below), then switch the
   shop on in Settings, with its time zone.
5. Run the workflow by hand: it is a dry run and reports `wouldSend`.
6. Set `APPOINTMENT_REMINDERS_SENDING_ENABLED=true`, run once by hand, check the
   email, then set `APPOINTMENT_REMINDERS_SCHEDULE_ENABLED=true`.

Flag for one shop (replace `SHOP-UUID`):

```sql
insert into public.feature_flags (flag_key, scope, shop_id, enabled, display_name, description)
values ('appointment_reminders', 'shop', 'SHOP-UUID', true, 'appointment_reminders', 'Pilot shop');
```

To stop: set either variable to anything else, switch the shop off, or set the
flag row to false. Without the flag, links already sent stop accepting answers.

The job runs twice an hour and GitHub may delay it, so the lead time is
approximate. A booking made inside the lead time is reminded on the next run.
