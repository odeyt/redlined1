/**
 * Acceptance flow against an in-memory database: a booking ~24h out is emailed
 * exactly once, the customer's link confirms it, and a shop with reminders off
 * gets nothing. The mail transport is a fake; nothing is sent.
 */
import { appointmentInstant, hasArrived, recipientFor, reminderTimezone } from '../core';
import { readReminderConfig } from '../config';
import { readLink, recordAnswer } from '../response';
import { runAppointmentReminders } from '../runner';
import type { OutboundEmail, SendResult } from '../../trialTips/runner';
import { isCustomerPortalPath } from '../../../proxy';
import { NextRequest } from 'next/server';
import { GET, POST } from '../../../app/api/appointment-response/route';

let routeDb: unknown;
jest.mock('@/lib/supabase-server', () => ({ createServerSupabase: () => routeDb }));

type Row = Record<string, unknown>;

/** Just enough of the query builder, including the slot's unique key. */
function fakeDb(tables: Record<string, Row[]>) {
  let nextId = 1;
  return {
    tables,
    from(name: string) {
      const filters: ((r: Row) => boolean)[] = [];
      let write: { kind: 'insert' | 'update'; values: Row } | null = null;
      let single = false;
      const run = () => {
        const all = (tables[name] ??= []);
        if (write?.kind === 'insert') {
          const v = write.values;
          if (all.some(r => r.appointment_id === v.appointment_id && r.appt_date === v.appt_date && r.appt_time === v.appt_time)) {
            return { data: null, error: { code: '23505', message: 'duplicate' } };
          }
          const row = { id: `r${nextId++}`, response: null, ...v };
          all.push(row);
          return { data: [row], error: null };
        }
        const hit = all.filter(r => filters.every(f => f(r)));
        if (write) hit.forEach(r => Object.assign(r, write!.values));
        return { data: single ? hit[0] ?? null : hit.map(r => ({ ...r })), error: null };
      };
      const q = {
        select: () => q,
        insert: (values: Row) => { write = { kind: 'insert', values }; return q; },
        update: (values: Row) => { write = { kind: 'update', values }; return q; },
        eq: (c: string, v: unknown) => { filters.push(r => r[c] === v); return q; },
        in: (c: string, v: unknown[]) => { filters.push(r => v.includes(r[c])); return q; },
        gte: (c: string, v: string) => { filters.push(r => String(r[c]) >= v); return q; },
        lte: (c: string, v: string) => { filters.push(r => String(r[c]) <= v); return q; },
        maybeSingle: () => { single = true; return q; },
        then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad),
      };
      return q;
    },
  };
}

// 2026-12-09 10:00 in New York.
const NOW = new Date('2026-12-09T15:00:00Z');

const config = readReminderConfig({
  APPOINTMENT_REMINDERS_SENDING_ENABLED: 'true',
  APPOINTMENT_REMINDERS_FROM_ADDRESS: 'reminders@redlined1.com',
  NEXT_PUBLIC_SITE_URL: 'https://app.example.test',
  RESEND_API_KEY: 'test-key',
});

const booking = (id: string, shop: string, extra: Row = {}): Row => ({
  id, shop_id: shop, date: '2026-12-10', time: '09:00', customer: 'Test Customer', customer_id: 'c1',
  vehicle: 'Test Car', service: 'Oil change', job_card: 'New Job', reminder: 'Confirmed', ...extra,
});

function world(appointments: Row[], settings: Row[] = [{ shop_id: 'pilot', enabled: true, lead_hours: 24, timezone: null }]) {
  return fakeDb({
    appointment_reminder_settings: settings,
    appointment_reminders: [],
    appointments,
    customers: [
      { id: 'c1', shop_id: 'pilot', name: 'Test Customer', email: 'customer@example.test' },
      { id: 'c2', shop_id: 'off', name: 'Test Customer', email: 'other@example.test' },
    ],
    shops: [{ id: 'pilot', name: 'Pilot Shop', archived_at: null }, { id: 'off', name: 'Off Shop', archived_at: null }],
    shop_settings: [
      { shop_id: 'pilot', company_name: 'Pilot Shop', address: '1 Main St, Hartford, CT 06101', phone: '555-0100', email: 'shop@example.test' },
      { shop_id: 'off', company_name: 'Off Shop', address: '2 Main St, Hartford, CT 06101' },
    ],
    shop_mirrors: [],
    feature_flags: [{ flag_key: 'appointment_reminders', scope: 'shop', shop_id: 'pilot', enabled: true }],
  });
}

function mailbox(result: SendResult = { ok: true, id: 'mail-1' }) {
  const sent: OutboundEmail[] = [];
  return { sent, transport: { send: async (m: OutboundEmail) => { sent.push(m); return result; } } };
}

const tokenIn = (m: OutboundEmail) => /\/appointment\/([A-Za-z0-9_-]+)/.exec(m.text)![1];

describe('appointment reminders', () => {
  it('sends once, and the customer can confirm from the link', async () => {
    const db = world([booking('a1', 'pilot')]);
    const mail = mailbox();

    const first = await runAppointmentReminders({ db, transport: mail.transport, config, now: NOW });
    const second = await runAppointmentReminders({ db, transport: mail.transport, config, now: new Date(NOW.getTime() + 1_800_000) });

    expect(first).toMatchObject({ mode: 'live', shopsEnabled: 1, sent: 1, failed: 0 });
    expect(second).toMatchObject({ sent: 0, alreadyHandled: 1 });
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]).toMatchObject({ to: 'customer@example.test', replyTo: 'shop@example.test' });
    expect(mail.sent[0].text).toContain('Thursday, December 10, 2026 at 9:00 AM');

    const token = tokenIn(mail.sent[0]);
    const stored = db.tables.appointment_reminders[0];
    expect(stored.status).toBe('sent');
    expect(JSON.stringify(stored)).not.toContain(token);

    // Opening the link answers nothing (mail scanners follow links).
    expect(await readLink(db, token, NOW)).toMatchObject({ view: { shopName: 'Pilot Shop', response: null } });
    expect(stored.response).toBeNull();

    expect(await recordAnswer(db, token, 'confirmed', '', NOW)).toBe('saved');
    expect(stored).toMatchObject({ response: 'confirmed', appointment_id: 'a1' });
  });

  it('captures a reschedule request without moving the appointment', async () => {
    const db = world([booking('a1', 'pilot')]);
    const mail = mailbox();
    await runAppointmentReminders({ db, transport: mail.transport, config, now: NOW });

    await recordAnswer(db, tokenIn(mail.sent[0]), 'reschedule_requested', 'Friday afternoon?', NOW);

    expect(db.tables.appointment_reminders[0]).toMatchObject({ response: 'reschedule_requested', response_note: 'Friday afternoon?' });
    expect(db.tables.appointments[0]).toMatchObject({ date: '2026-12-10', time: '09:00' });
  });

  it('queues nothing for a shop with reminders off or never set up', async () => {
    for (const settings of [[], [{ shop_id: 'off', enabled: false, lead_hours: 24 }]]) {
      const db = world([booking('a1', 'off', { customer_id: 'c2' })], settings);
      const mail = mailbox();
      const report = await runAppointmentReminders({ db, transport: mail.transport, config, now: NOW });
      expect(report).toMatchObject({ shopsEnabled: 0, sent: 0, wouldSend: 0 });
      expect(mail.sent).toHaveLength(0);
      expect(db.tables.appointment_reminders).toHaveLength(0);
    }
  });

  it('needs the feature flag as well as the shop switch', async () => {
    const db = world([booking('a1', 'pilot')]);
    const mail = mailbox();
    await runAppointmentReminders({ db, transport: mail.transport, config, now: NOW });
    const token = tokenIn(mail.sent[0]);
    expect(await readLink(db, token, NOW)).not.toBe('gone');

    // Withdrawn: the link stops working.
    db.tables.feature_flags[0].enabled = false;
    expect(await recordAnswer(db, token, 'confirmed', '', NOW)).toBe('gone');

    // Never granted: switched on in Settings, still nothing sent.
    for (const rows of [[], [{ flag_key: 'appointment_reminders', scope: 'shop', shop_id: 'off', enabled: true }]]) {
      const other = world([booking('a1', 'pilot')]);
      other.tables.feature_flags = rows;
      expect(await runAppointmentReminders({ db: other, transport: mail.transport, config, now: NOW }))
        .toMatchObject({ shopsEnabled: 0, sent: 0 });
      expect(other.tables.appointment_reminders).toHaveLength(0);
    }
    expect(mail.sent).toHaveLength(1);
  });

  it('does not email another shop, an arrived or past booking, or one outside the window', async () => {
    const db = world([
      booking('other-shop', 'off', { customer_id: 'c2' }),
      booking('checked-in', 'pilot', { reminder: 'Checked in' }),
      booking('has-job', 'pilot', { job_card: 'JC-1001' }),
      booking('past', 'pilot', { date: '2026-12-09', time: '08:00' }),
      booking('too-far', 'pilot', { time: '11:00' }),
    ]);
    const mail = mailbox();
    const report = await runAppointmentReminders({ db, transport: mail.transport, config, now: NOW });
    expect(report.sent).toBe(0);
    expect(mail.sent).toHaveLength(0);
  });

  it('never guesses the recipient', async () => {
    const db = world([
      booking('unlinked', 'pilot', { customer_id: null }),
      booking('renamed', 'pilot', { customer: 'Somebody Else' }),
    ]);
    const mail = mailbox();
    expect(await runAppointmentReminders({ db, transport: mail.transport, config, now: NOW }))
      .toMatchObject({ noEmail: 2, sent: 0 });
  });

  it('is a dry run until configured, recording nothing', async () => {
    const db = world([booking('a1', 'pilot')]);
    const mail = mailbox();
    const report = await runAppointmentReminders({ db, transport: mail.transport, config: readReminderConfig({}), now: NOW });
    expect(report).toMatchObject({ mode: 'dry-run', wouldSend: 1, sent: 0 });
    expect(mail.sent).toHaveLength(0);
    expect(db.tables.appointment_reminders).toHaveLength(0);
  });

  it('retries a rejected send but never an uncertain one', async () => {
    for (const [certainty, attempts] of [['rejected', 2], ['uncertain', 1]] as const) {
      const db = world([booking('a1', 'pilot')]);
      const mail = mailbox({ ok: false, certainty, message: 'no: customer@example.test' });
      await runAppointmentReminders({ db, transport: mail.transport, config, now: NOW });
      await runAppointmentReminders({ db, transport: mail.transport, config, now: NOW });
      expect(mail.sent).toHaveLength(attempts);
      expect(db.tables.appointment_reminders).toHaveLength(1);
      expect(db.tables.appointment_reminders[0].last_error).toBe('no: [address]');
    }
  });

  it('retires the link when the appointment is removed, moved or over', async () => {
    const db = world([booking('a1', 'pilot')]);
    const mail = mailbox();
    await runAppointmentReminders({ db, transport: mail.transport, config, now: NOW });
    const token = tokenIn(mail.sent[0]);

    expect(await readLink(db, token, new Date('2026-12-10T15:00:00Z'))).toBe('gone');
    expect(await readLink(db, 'x'.repeat(43), NOW)).toBe('gone');
    db.tables.appointments[0].time = '14:00';
    expect(await recordAnswer(db, token, 'confirmed', '', NOW)).toBe('gone');
    db.tables.appointments.length = 0;
    expect(await readLink(db, token, NOW)).toBe('gone');
    expect(db.tables.appointment_reminders[0].response).toBeNull();
  });

  it('reads wall-clock times in the shop zone, across daylight saving', () => {
    expect(appointmentInstant('2026-12-10', '09:00', 'America/New_York')!.toISOString()).toBe('2026-12-10T14:00:00.000Z');
    expect(appointmentInstant('2026-07-10', '09:00', 'America/New_York')!.toISOString()).toBe('2026-07-10T13:00:00.000Z');
    expect(appointmentInstant('2026-12-10', '09:00', 'Asia/Vientiane')!.toISOString()).toBe('2026-12-10T02:00:00.000Z');
    expect(appointmentInstant('soon', '09:00', 'UTC')).toBeNull();
    expect(reminderTimezone(['', 'Not/AZone'], 'Vientiane, Laos')).toBeNull();
    expect(hasArrived({ reminder: 'Confirmed', job_card: 'New Job' })).toBe(false);
    expect(recipientFor({ customer: 'A' }, { name: 'A', email: 'not-an-address' })).toBeNull();
  });

  it('opens only the reminder page and its API to signed-out visitors', () => {
    expect(isCustomerPortalPath('/appointment/abc')).toBe(true);
    expect(isCustomerPortalPath('/api/appointment-response')).toBe(true);
    expect(isCustomerPortalPath('/appointment/abc/edit')).toBe(false);
    expect(isCustomerPortalPath('/appointments')).toBe(false);
    expect(isCustomerPortalPath('/api/appointment-response/other')).toBe(false);
  });
});

describe('the link API', () => {
  const url = 'https://app.example.test/api/appointment-response';
  const post = (body: unknown) => POST(new NextRequest(url, { method: 'POST', body: JSON.stringify(body) }));

  beforeAll(() => { jest.useFakeTimers().setSystemTime(NOW); });
  afterAll(() => { jest.useRealTimers(); });

  it('reads on GET, answers only on a valid POST', async () => {
    const db = world([booking('a1', 'pilot')]);
    routeDb = db;
    const mail = mailbox();
    await runAppointmentReminders({ db, transport: mail.transport, config, now: NOW });
    const token = tokenIn(mail.sent[0]);

    const read = await GET(new NextRequest(`${url}?token=${token}`));
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ shopName: 'Pilot Shop', response: null });
    expect(db.tables.appointment_reminders[0].response).toBeNull();

    expect((await post({ token, answer: 'cancel' })).status).toBe(400);
    expect((await post({ token: 'x'.repeat(43), answer: 'confirmed' })).status).toBe(404);
    expect(db.tables.appointment_reminders[0].response).toBeNull();

    expect((await post({ token, answer: 'confirmed' })).status).toBe(200);
    expect(db.tables.appointment_reminders[0].response).toBe('confirmed');
  });
});
