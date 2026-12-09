/**
 * One pass of the reminder job (.github/workflows/appointment-reminders.yml).
 *
 * For each shop that has the feature flag and has switched reminders on: take its upcoming appointments
 * that are inside the lead window, claim a row for the slot (the unique key
 * means a slot is only ever emailed once), send, and record the outcome. A
 * definite rejection may be retried on a later pass; an uncertain outcome never
 * is. The report carries counts only, no names or addresses.
 */
import { mergedShopScope } from '../shops/mergedScope';
import type { MailTransport, SendResult } from '../trialTips/runner';
import {
  DEFAULT_LEAD_HOURS, appointmentInstant, hasArrived, isDue, recipientFor, reminderTimezone, renderReminderEmail,
} from './core';
import type { ReminderConfig } from './config';
import { remindersFlagOn } from './flag';
import { hashToken, newToken } from './token';

export interface ReminderDb { from(table: string): unknown }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Chain = any;
type Row = Record<string, unknown>;
interface Result { data: Row[] | null; error: { message?: string; code?: string } | null }

const table = (db: ReminderDb, name: string) => db.from(name) as Chain;
const str = (v: unknown) => (v == null ? '' : String(v));
const day = (d: Date) => d.toISOString().slice(0, 10);

async function rows(query: PromiseLike<Result>): Promise<Row[]> {
  const res = await query;
  if (res.error) throw new Error(res.error.message ?? 'query failed');
  return res.data ?? [];
}

export interface ReminderReport {
  mode: 'live' | 'dry-run';
  blockers: string[];
  shopsEnabled: number;
  sent: number;
  wouldSend: number;
  alreadyHandled: number;
  noEmail: number;
  noTimezone: number;
  failed: number;
  uncertain: number;
}

export async function runAppointmentReminders(opts: {
  db: ReminderDb;
  transport: MailTransport | null;
  config: ReminderConfig;
  now?: Date;
}): Promise<ReminderReport> {
  const { db, config } = opts;
  const now = opts.now ?? new Date();
  const live = config.live && !!opts.transport;
  const report: ReminderReport = {
    mode: live ? 'live' : 'dry-run', blockers: config.blockers, shopsEnabled: 0,
    sent: 0, wouldSend: 0, alreadyHandled: 0, noEmail: 0, noTimezone: 0, failed: 0, uncertain: 0,
  };

  const enabled = await rows(table(db, 'appointment_reminder_settings').select('*').eq('enabled', true));

  for (const setting of enabled) {
    const shopId = str(setting.shop_id);
    const [shop] = await rows(table(db, 'shops').select('id, name, archived_at').eq('id', shopId));
    if (!shop || shop.archived_at || !(await remindersFlagOn(db, shopId))) continue;
    report.shopsEnabled += 1;

    const [profile] = await rows(table(db, 'shop_settings').select('*').eq('shop_id', shopId));
    const timezone = reminderTimezone([str(setting.timezone), str(profile?.timezone)], str(profile?.address));
    if (!timezone) { report.noTimezone += 1; continue; }

    const leadHours = Number(setting.lead_hours) || DEFAULT_LEAD_HOURS;
    const scope = await mergedShopScope(db as Parameters<typeof mergedShopScope>[0], shopId);
    // A day either side of the window, so no timezone can hide an appointment.
    const appointments = await rows(
      table(db, 'appointments').select('*').in('shop_id', scope)
        .gte('date', day(new Date(now.getTime() - 86_400_000)))
        .lte('date', day(new Date(now.getTime() + (leadHours + 24) * 3_600_000))),
    );
    const due = appointments.filter(a => {
      const start = appointmentInstant(str(a.date), str(a.time), timezone);
      return start !== null && isDue(start, now, leadHours) && !hasArrived(a);
    });
    if (due.length === 0) continue;

    const customerIds = [...new Set(due.map(a => str(a.customer_id)).filter(Boolean))];
    const customers = customerIds.length
      ? await rows(table(db, 'customers').select('id, name, email').in('shop_id', scope).in('id', customerIds))
      : [];
    const byId = new Map(customers.map(c => [str(c.id), c]));

    for (const appt of due) {
      const slot = { appointment_id: str(appt.id), appt_date: str(appt.date), appt_time: str(appt.time) };
      const [existing] = await rows(
        table(db, 'appointment_reminders').select('id, status')
          .eq('appointment_id', slot.appointment_id)
          .eq('appt_date', slot.appt_date)
          .eq('appt_time', slot.appt_time),
      );
      if (existing && existing.status !== 'failed') { report.alreadyHandled += 1; continue; }

      const email = recipientFor(appt, byId.get(str(appt.customer_id)));
      if (!email) { report.noEmail += 1; continue; }
      if (!live) { report.wouldSend += 1; continue; }

      // Claim before sending.
      const token = newToken();
      const claim = { status: 'claimed', token_hash: hashToken(token), claimed_at: now.toISOString(), last_error: null };
      const claimed: Result = await (existing
        ? table(db, 'appointment_reminders').update(claim).eq('id', existing.id).eq('status', 'failed').select('id')
        : table(db, 'appointment_reminders').insert({ shop_id: shopId, ...slot, ...claim }).select('id'));
      // 23505: another run claimed this slot first.
      if (claimed.error && claimed.error.code !== '23505') throw new Error(`claim failed: ${claimed.error.message}`);
      const id = str(claimed.data?.[0]?.id);
      if (!id) { report.alreadyHandled += 1; continue; }

      const shopName = str(profile?.company_name) || str(shop.name);
      const rendered = renderReminderEmail({
        shopName,
        shopPhone: str(profile?.phone),
        customer: str(appt.customer),
        vehicle: str(appt.vehicle),
        service: str(appt.service),
        date: slot.appt_date,
        time: slot.appt_time,
        link: `${config.appUrl}/appointment/${token}`,
      });

      let result: SendResult;
      try {
        result = await opts.transport!.send({
          from: `${shopName.replace(/[\r\n<>",]/g, '').trim() || 'Your shop'} <${config.fromAddress}>`,
          to: email,
          replyTo: str(profile?.email) || config.fromAddress!,
          ...rendered,
          headers: {},
          tags: [{ name: 'campaign', value: 'appointment_reminder' }],
        }, `appointment-reminder/${id}/${claim.token_hash.slice(0, 16)}`);
      } catch (e) {
        result = { ok: false, certainty: 'uncertain', message: String((e as Error)?.message ?? e) };
      }

      const outcome = result.ok
        ? { status: 'sent', sent_at: now.toISOString(), resend_email_id: result.id }
        : {
            status: result.certainty === 'rejected' ? 'failed' : 'uncertain',
            // Provider errors can echo the recipient.
            last_error: result.message.replace(/[^\s@<>"'()]+@[^\s@<>"'()]+/g, '[address]').slice(0, 300),
          };
      const saved: Result = await table(db, 'appointment_reminders').update(outcome).eq('id', id);
      if (result.ok) report.sent += 1;
      else if (outcome.status === 'failed') report.failed += 1;
      else report.uncertain += 1;
      // An unsaved outcome leaves the row 'claimed', which blocks a resend.
      if (saved?.error) report.uncertain += 1;
    }
  }
  return report;
}
