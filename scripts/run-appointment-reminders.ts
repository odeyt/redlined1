/**
 * One pass of the appointment reminders, run by
 * .github/workflows/appointment-reminders.yml. DRY RUN unless every gate in
 * lib/appointmentReminders/config.ts passes. Prints counts only.
 *
 * Usage: npm run appointment-reminders:run
 */
import { createClient } from '@supabase/supabase-js';
import { config as loadEnv } from 'dotenv';

loadEnv({ path: '.env.local' });

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
    process.exit(1);
  }
  const { readReminderConfig } = await import('../lib/appointmentReminders/config');
  const { runAppointmentReminders } = await import('../lib/appointmentReminders/runner');
  const config = readReminderConfig();
  const transport = config.live
    ? (await import('../lib/trialTips/resendTransport')).resendTransport(config.resendApiKey!)
    : null;

  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const report = await runAppointmentReminders({ db, transport, config });
  console.log(JSON.stringify(report, null, 2));
  if (report.failed + report.uncertain > 0) process.exit(2);
}

main().catch(err => {
  console.error('[appointment-reminders] run failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
