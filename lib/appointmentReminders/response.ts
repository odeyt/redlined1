/**
 * What a customer's link shows and records. Never moves or edits the
 * appointment: a reschedule request is only captured for the shop.
 */
import { appointmentInstant, reminderTimezone, whenText } from './core';
import { remindersFlagOn } from './flag';
import type { ReminderDb } from './runner';
import { hashToken } from './token';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Chain = any;
type Row = Record<string, unknown>;

export type CustomerAnswer = 'confirmed' | 'reschedule_requested';

export interface LinkView {
  shopName: string;
  shopPhone: string;
  when: string;
  service: string;
  response: CustomerAnswer | null;
}

const str = (v: unknown) => (v == null ? '' : String(v));

async function one(db: ReminderDb, name: string, column: string, value: string): Promise<Row | null> {
  const { data, error } = await (db.from(name) as Chain).select('*').eq(column, value).maybeSingle();
  if (error) throw new Error(error.message);
  return data ?? null;
}

/**
 * 'gone' covers a wrong token, a cancelled or moved appointment, a past one,
 * and a shop whose flag was withdrawn (it could not see the answer).
 */
export async function readLink(
  db: ReminderDb,
  token: string,
  now = new Date(),
): Promise<{ reminderId: string; view: LinkView } | 'gone'> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return 'gone';
  const reminder = await one(db, 'appointment_reminders', 'token_hash', hashToken(token));
  if (!reminder) return 'gone';
  const appt = await one(db, 'appointments', 'id', str(reminder.appointment_id));
  if (!appt || str(appt.date) !== str(reminder.appt_date) || str(appt.time) !== str(reminder.appt_time)) return 'gone';

  const shopId = str(reminder.shop_id);
  if (!(await remindersFlagOn(db, shopId))) return 'gone';
  const [shop, profile, setting] = await Promise.all([
    one(db, 'shops', 'id', shopId),
    one(db, 'shop_settings', 'shop_id', shopId),
    one(db, 'appointment_reminder_settings', 'shop_id', shopId),
  ]);
  const timezone = reminderTimezone([str(setting?.timezone), str(profile?.timezone)], str(profile?.address));
  const start = timezone ? appointmentInstant(str(appt.date), str(appt.time), timezone) : null;
  if (!start || start.getTime() <= now.getTime()) return 'gone';

  return {
    reminderId: str(reminder.id),
    view: {
      shopName: str(profile?.company_name) || str(shop?.name),
      shopPhone: str(profile?.phone),
      when: whenText(str(appt.date), str(appt.time)),
      service: str(appt.service),
      response: (reminder.response as CustomerAnswer | null) ?? null,
    },
  };
}

export async function recordAnswer(
  db: ReminderDb,
  token: string,
  answer: CustomerAnswer,
  note: string,
  now = new Date(),
): Promise<'saved' | 'gone'> {
  const found = await readLink(db, token, now);
  if (found === 'gone') return 'gone';
  const { error } = await (db.from('appointment_reminders') as Chain)
    .update({
      response: answer,
      response_note: answer === 'reschedule_requested' ? note.trim().slice(0, 500) || null : null,
      responded_at: now.toISOString(),
    })
    .eq('id', found.reminderId);
  if (error) throw new Error(error.message);
  return 'saved';
}
