/**
 * Pure rules for appointment reminders: when one is due, who may get it, and
 * what it says.
 *
 * An appointment is a wall-clock date and time with no zone
 * (lib/domain/appointments), so the shop's timezone turns it into an instant.
 * There is no cancelled or completed status: cancelling deletes the row, and
 * arrival shows as the "Checked in" marker or a linked job card.
 */
import { isValidTimezone, parseStateFromAddress, STATE_TIMEZONES } from '../morningBrief/timezone';

export const DEFAULT_LEAD_HOURS = 24;

/**
 * The first valid stored zone, else the US state in the shop's address, else
 * null. Never a default: a guessed zone sends the reminder at the wrong hour.
 */
export function reminderTimezone(
  stored: (string | null | undefined)[],
  address: string | null | undefined,
): string | null {
  for (const tz of stored) {
    if (tz && isValidTimezone(tz.trim())) return tz.trim();
  }
  const state = parseStateFromAddress(address);
  return state ? STATE_TIMEZONES[state] ?? null : null;
}

function offsetMs(at: number, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(at));
  const n = (type: string) => Number(parts.find(p => p.type === type)?.value);
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - at;
}

/** The instant of a shop-local 'YYYY-MM-DD' 'HH:MM', or null if unreadable. */
export function appointmentInstant(date: string, time: string, timezone: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})/.exec(time);
  if (!d || !t) return null;
  const wall = Date.UTC(+d[1], +d[2] - 1, +d[3], +t[1], +t[2]);
  const first = wall - offsetMs(wall, timezone);
  return new Date(wall - offsetMs(first, timezone));
}

/** True once inside the lead window and still before the appointment. */
export function isDue(start: Date, now: Date, leadHours: number): boolean {
  const ahead = start.getTime() - now.getTime();
  return ahead > 0 && ahead <= leadHours * 3_600_000;
}

/** The customer has already arrived (the visit is under way or done). */
export function hasArrived(appt: { reminder?: unknown; job_card?: unknown }): boolean {
  const jobCard = String(appt.job_card ?? '').trim();
  return appt.reminder === 'Checked in' || (jobCard !== '' && jobCard !== 'New Job');
}

const normalized = (v: unknown) => String(v ?? '').trim().toLowerCase();

/**
 * The address for an appointment: only from the customer record it is linked
 * to, and only while the names still agree.
 */
export function recipientFor(
  appt: { customer?: unknown },
  customer: { name?: unknown; email?: unknown } | undefined,
): string | null {
  if (!customer || normalized(customer.name) !== normalized(appt.customer)) return null;
  const email = String(customer.email ?? '').trim();
  return /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email) ? email : null;
}

/** "Thursday, December 10, 2026 at 9:00 AM" from the stored wall-clock strings. */
export function whenText(date: string, time: string): string {
  const at = appointmentInstant(date, time, 'UTC');
  if (!at) return `${date} ${time}`;
  const day = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', dateStyle: 'full' }).format(at);
  const clock = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', timeStyle: 'short' }).format(at);
  return `${day} at ${clock}`;
}

export interface ReminderEmailInput {
  shopName: string;
  shopPhone: string;
  customer: string;
  vehicle: string;
  service: string;
  date: string;
  time: string;
  link: string;
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function renderReminderEmail(i: ReminderEmailInput): { subject: string; html: string; text: string } {
  const when = whenText(i.date, i.time);
  const details = [i.service, i.vehicle].filter(Boolean).join(' — ');
  const call = i.shopPhone ? `Questions? Call ${i.shopPhone}.` : 'Questions? Reply to this email.';
  const subject = `Appointment reminder: ${when}`.slice(0, 150);
  const text = [
    `Hello ${i.customer},`,
    '',
    `This is a reminder of your appointment with ${i.shopName} on ${when}.`,
    details,
    '',
    `Confirm or ask to reschedule: ${i.link}`,
    '',
    call,
  ].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#222">
<p>Hello ${esc(i.customer)},</p>
<p>This is a reminder of your appointment with <strong>${esc(i.shopName)}</strong> on <strong>${esc(when)}</strong>.</p>
${details ? `<p>${esc(details)}</p>` : ''}
<p><a href="${esc(i.link)}" style="display:inline-block;background:#cc0000;color:#fff;padding:12px 22px;border-radius:6px;text-decoration:none">Confirm or reschedule</a></p>
<p>${esc(call)}</p>
</div>`;
  return { subject, html, text };
}
