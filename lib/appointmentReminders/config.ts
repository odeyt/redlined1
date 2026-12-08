/**
 * Launch gates. Anything short of fully configured is a dry run that sends and
 * records nothing; the per-shop switch is a separate gate on top.
 */
import { RESEND_SANDBOX_SENDER, VERIFIED_SENDER_DOMAIN } from '../trialTips/config';

export interface ReminderConfig {
  live: boolean;
  blockers: string[];
  fromAddress: string | null;
  appUrl: string | null;
  resendApiKey: string | null;
}

export function readReminderConfig(env: Record<string, string | undefined> = process.env): ReminderConfig {
  const blockers: string[] = [];
  if (env.APPOINTMENT_REMINDERS_SENDING_ENABLED !== 'true') {
    blockers.push('APPOINTMENT_REMINDERS_SENDING_ENABLED is not "true" (sending is off by default)');
  }

  const from = env.APPOINTMENT_REMINDERS_FROM_ADDRESS?.trim() ?? '';
  const fromOk = /^[^\s@<>]+@[^\s@<>]+$/.test(from)
    && from.toLowerCase().endsWith('@' + VERIFIED_SENDER_DOMAIN)
    && from.toLowerCase() !== RESEND_SANDBOX_SENDER;
  if (!fromOk) blockers.push(`APPOINTMENT_REMINDERS_FROM_ADDRESS must be a bare address at @${VERIFIED_SENDER_DOMAIN}`);

  let appUrl: string | null = null;
  try {
    const url = new URL(env.NEXT_PUBLIC_SITE_URL ?? '');
    if (url.protocol === 'https:') appUrl = url.origin;
  } catch { /* reported below */ }
  if (!appUrl) blockers.push('NEXT_PUBLIC_SITE_URL must be an https origin');

  const resendApiKey = env.RESEND_API_KEY?.trim() || null;
  if (!resendApiKey) blockers.push('RESEND_API_KEY is not set');

  return { live: blockers.length === 0, blockers, fromAddress: fromOk ? from : null, appUrl, resendApiKey };
}
