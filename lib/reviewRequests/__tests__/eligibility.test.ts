/**
 * Eligibility for a Google review email. The mail transport is a fake.
 * Nothing is sent, and no database is contacted.
 */
import type { OutboundEmail, SendResult } from '@/lib/trialTips/runner';
import { decideReviewRequest, REMINDER_DELAY_MS } from '../eligibility';
import { runReviewRequests, type ReviewDb } from '../runner';

type Row = Record<string, unknown>;

interface Result {
  data: Row[] | Row | null;
  error: { code?: string; message?: string } | null;
}

function fakeDb(tables: Record<string, Row[]>): ReviewDb & { tables: Record<string, Row[]> } {
  let seq = 1;
  return {
    tables,
    from(name: string) {
      const filters: ((row: Row) => boolean)[] = [];
      let op: 'select' | 'insert' | 'update' = 'select';
      let payload: Row | null = null;
      let limitN: number | null = null;
      let orderBy: { col: string; asc: boolean } | null = null;
      let asOne = false;
      const run = (): Result => {
        const all = (tables[name] ??= []);
        if (op === 'insert' && payload) {
          const duplicate = name === 'review_requests'
            ? all.some(row => row.repair_order_id === payload!.repair_order_id)
            : name === 'customer_email_unsubscribe_tokens'
              ? all.some(row => row.customer_id === payload!.customer_id || row.token === payload!.token)
              : false;
          if (duplicate) return { data: null, error: { code: '23505', message: 'duplicate' } };
          const row = { id: `id-${seq++}`, ...payload };
          all.push(row);
          return { data: [{ ...row }], error: null };
        }
        let hit = all.filter(row => filters.every(fn => fn(row)));
        if (op === 'update' && payload) hit.forEach(row => Object.assign(row, payload));
        if (orderBy) {
          const spec = orderBy;
          hit = [...hit].sort((a, b) => {
            const cmp = String(a[spec.col]).localeCompare(String(b[spec.col]));
            return spec.asc ? cmp : -cmp;
          });
        }
        if (limitN != null) hit = hit.slice(0, limitN);
        if (asOne) return { data: hit[0] ? { ...hit[0] } : null, error: null };
        return { data: hit.map(row => ({ ...row })), error: null };
      };
      const query = {
        select: () => query,
        insert: (values: Row) => { op = 'insert'; payload = values; return query; },
        update: (values: Row) => { op = 'update'; payload = values; return query; },
        eq: (column: string, value: unknown) => { filters.push(row => row[column] === value); return query; },
        in: (column: string, value: unknown[]) => { filters.push(row => value.includes(row[column])); return query; },
        gte: (column: string, value: string) => { filters.push(row => String(row[column]) >= value); return query; },
        is: (column: string, value: null) => { filters.push(row => (row[column] ?? null) === value); return query; },
        order: (column: string, opts?: { ascending?: boolean }) => {
          orderBy = { col: column, asc: opts?.ascending !== false };
          return query;
        },
        limit: (n: number) => { limitN = n; return query; },
        maybeSingle: () => { asOne = true; return query; },
        then: (ok: (value: Result) => unknown, bad?: (err: unknown) => unknown) => Promise.resolve(run()).then(ok, bad),
      };
      return query;
    },
  };
}

const SHOP = 'shop-1';
const OTHER = 'shop-2';
const CUTOFF = '2026-12-10T00:00:00.000Z';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const REVIEW = 'https://g.page/r/example/review';
const APP = 'https://redlined1.com';

function flag(shopId: string | null, enabled: boolean, scope = 'shop', updated = CUTOFF): Row {
  return { flag_key: 'review_requests', scope, shop_id: shopId, enabled, updated_at: updated };
}

function baseTables(patch: Partial<Record<string, Row[]>> = {}): Record<string, Row[]> {
  return {
    feature_flags: [
      flag(SHOP, true),
      flag(null, false, 'global', '2026-01-01T00:00:00.000Z'),
    ],
    shops: [
      { id: SHOP, name: 'D1 Imports', archived_at: null },
      { id: OTHER, name: 'Other Shop', archived_at: null },
    ],
    shop_settings: [
      { shop_id: SHOP, company_name: 'D1 Imports', google_review_url: REVIEW, email: 'shop@example.test' },
      { shop_id: OTHER, company_name: 'Other Shop', google_review_url: REVIEW, email: '' },
    ],
    ro_status_events: [{
      repair_order_id: 'ro-1', shop_id: SHOP, new_status: 'Complete',
      created_at: '2026-12-14T08:00:00.000Z', vehicle: '2014 Hilux', customer_name: 'Sam Customer',
    }],
    repair_orders: [{
      id: 'ro-1', shop_id: SHOP, status: 'Complete', customer_id: 'c1',
      customer_name: 'Sam Customer', vehicle: '2014 Hilux',
    }],
    customers: [{
      id: 'c1', shop_id: SHOP, name: 'Sam Customer', email: 'sam@example.test', email_opt_out_at: null,
    }],
    review_requests: [],
    customer_email_unsubscribe_tokens: [],
    ...patch,
  };
}

function mailbox(result: SendResult = { ok: true, id: 'mail-1' }) {
  const sent: { message: OutboundEmail; key: string }[] = [];
  return {
    sent,
    transport: {
      send: async (message: OutboundEmail, key: string) => {
        sent.push({ message, key });
        return result;
      },
    },
  };
}

function pass(db: ReviewDb, transport: { send: (m: OutboundEmail, key: string) => Promise<SendResult> } | null, now = NOW) {
  return runReviewRequests({ db, transport, appUrl: APP, now });
}

const sentRow = {
  status: 'sent',
  initial_sent_at: '2026-12-15T00:00:00.000Z',
  reminder_sent_at: null,
  reminder_due_at: '2026-12-18T00:00:00.000Z',
  created_at: '2026-12-15T00:00:00.000Z',
};

describe('decideReviewRequest', () => {
  const ready = {
    flagOn: true,
    hasReviewUrl: true,
    finishAt: '2026-12-14T00:00:00.000Z',
    currentStatus: 'Complete',
    email: 'sam@example.test',
    optedOut: false,
    existing: null,
    now: '2026-12-15T00:00:00.000Z',
  };

  it('flag off is a no-op', () => {
    expect(decideReviewRequest({ ...ready, flagOn: false }).kind).toBe('ignore');
  });

  it('opt-out is skipped', () => {
    expect(decideReviewRequest({ ...ready, optedOut: true })).toMatchObject({
      kind: 'insert', status: 'skipped_opt_out',
    });
  });

  it('no email is skipped', () => {
    expect(decideReviewRequest({ ...ready, email: ' ' })).toMatchObject({
      kind: 'insert', status: 'skipped_no_email',
    });
  });

  it('a reopened order is skipped', () => {
    expect(decideReviewRequest({ ...ready, currentStatus: 'In Progress' })).toMatchObject({
      kind: 'insert', status: 'skipped_reopened',
    });
  });

  it('treats Closed the same as Complete', () => {
    expect(decideReviewRequest({ ...ready, currentStatus: 'Closed' }).kind).toBe('send_initial');
  });

  it('an initial that already went out is not sent again before the reminder is due', () => {
    expect(decideReviewRequest({ ...ready, existing: sentRow }).kind).toBe('ignore');
  });

  it('sends the reminder once, then stops', () => {
    expect(decideReviewRequest({ ...ready, now: sentRow.reminder_due_at, existing: sentRow }).kind).toBe('send_reminder');
    expect(decideReviewRequest({
      ...ready,
      now: '2026-12-19T00:00:00.000Z',
      existing: { ...sentRow, status: 'reminded', reminder_sent_at: sentRow.reminder_due_at },
    }).kind).toBe('ignore');
  });
});

describe('runReviewRequests', () => {
  it('flag off: no rows and no email', async () => {
    const db = fakeDb(baseTables({
      feature_flags: [flag(SHOP, false), flag(null, false, 'global', '2026-01-01T00:00:00.000Z')],
    }));
    const box = mailbox();
    const report = await pass(db, box.transport);
    expect(report.shopsEnabled).toBe(0);
    expect(report.sent).toBe(0);
    expect(box.sent).toHaveLength(0);
    expect(db.tables.review_requests).toHaveLength(0);
  });

  it('skips a customer who opted out', async () => {
    const db = fakeDb(baseTables({
      customers: [{ id: 'c1', name: 'Sam Customer', email: 'sam@example.test', email_opt_out_at: '2026-12-01T00:00:00.000Z' }],
    }));
    const box = mailbox();
    const report = await pass(db, box.transport);
    expect(box.sent).toHaveLength(0);
    expect(report.skippedOptOut).toBe(1);
    expect(db.tables.review_requests[0].status).toBe('skipped_opt_out');
  });

  it('skips a customer with no email', async () => {
    const db = fakeDb(baseTables({
      customers: [{ id: 'c1', name: 'Sam Customer', email: '', email_opt_out_at: null }],
    }));
    const box = mailbox();
    const report = await pass(db, box.transport);
    expect(box.sent).toHaveLength(0);
    expect(report.skippedNoEmail).toBe(1);
    expect(db.tables.review_requests[0].status).toBe('skipped_no_email');
  });

  it('skips an order that was finished and then reopened', async () => {
    const db = fakeDb(baseTables({
      repair_orders: [{ id: 'ro-1', status: 'In Progress', customer_id: 'c1', customer_name: 'Sam Customer', vehicle: '2014 Hilux' }],
    }));
    const box = mailbox();
    const report = await pass(db, box.transport);
    expect(box.sent).toHaveLength(0);
    expect(report.skippedReopened).toBe(1);
    expect(db.tables.review_requests[0].status).toBe('skipped_reopened');
  });

  it('does not backfill an order that finished before the flag was enabled', async () => {
    const db = fakeDb(baseTables({
      ro_status_events: [{
        repair_order_id: 'ro-1', shop_id: SHOP, new_status: 'Complete',
        created_at: '2026-12-01T00:00:00.000Z', vehicle: '2014 Hilux', customer_name: 'Sam Customer',
      }],
    }));
    const box = mailbox();
    await pass(db, box.transport);
    expect(box.sent).toHaveLength(0);
    expect(db.tables.review_requests).toHaveLength(0);
  });

  it('sends the initial email once', async () => {
    const db = fakeDb(baseTables());
    const box = mailbox();
    const first = await pass(db, box.transport);
    const second = await pass(db, box.transport);
    expect(first.sent).toBe(1);
    expect(second.sent).toBe(0);
    expect(second.reminded).toBe(0);
    expect(box.sent).toHaveLength(1);
    expect(box.sent[0].key).toBe('review-request/ro-1/initial');
    expect(box.sent[0].message.subject).toBe('How did we do on your 2014 Hilux?');
    expect(box.sent[0].message.text).toContain('Hi Sam,');
    expect(box.sent[0].message.text).toContain(`Leave a review: ${REVIEW}`);
    expect(box.sent[0].message.text).toContain('Unsubscribe: https://redlined1.com/api/review-requests/unsubscribe?token=');
    expect(box.sent[0].message.headers['List-Unsubscribe']).toMatch(/^<https:\/\/redlined1\.com\/api\/review-requests\/unsubscribe\?token=/);
    expect(db.tables.review_requests[0].status).toBe('sent');
    expect(db.tables.review_requests[0].reminder_due_at).toBe(new Date(NOW.getTime() + REMINDER_DELAY_MS).toISOString());
  });

  it('sends one reminder three days later and then stops', async () => {
    const db = fakeDb(baseTables());
    const box = mailbox();
    await pass(db, box.transport, NOW);
    const early = await pass(db, box.transport, new Date(NOW.getTime() + 2 * 24 * 60 * 60 * 1000));
    expect(early.reminded).toBe(0);
    expect(box.sent).toHaveLength(1);

    const due = new Date(NOW.getTime() + REMINDER_DELAY_MS);
    const reminder = await pass(db, box.transport, due);
    expect(reminder.reminded).toBe(1);
    expect(reminder.sent).toBe(0);
    expect(box.sent).toHaveLength(2);
    expect(box.sent[1].key).toBe('review-request/ro-1/reminder');
    expect(box.sent[1].message.text).toContain('just a quick follow-up');
    expect(box.sent[1].message.text).toContain('Unsubscribe:');

    const again = await pass(db, box.transport, new Date(due.getTime() + 24 * 60 * 60 * 1000));
    expect(again.sent).toBe(0);
    expect(again.reminded).toBe(0);
    expect(box.sent).toHaveLength(2);
    expect(db.tables.review_requests[0].status).toBe('reminded');
  });

  it('does not remind when the order was reopened or the customer opted out', async () => {
    const reopened = fakeDb(baseTables());
    const reopenedBox = mailbox();
    await pass(reopened, reopenedBox.transport);
    reopened.tables.repair_orders[0].status = 'In Progress';
    await pass(reopened, reopenedBox.transport, new Date(NOW.getTime() + REMINDER_DELAY_MS));
    expect(reopenedBox.sent).toHaveLength(1);
    expect(reopened.tables.review_requests[0].status).toBe('skipped_reopened');

    const opted = fakeDb(baseTables());
    const optedBox = mailbox();
    await pass(opted, optedBox.transport);
    opted.tables.customers[0].email_opt_out_at = '2026-12-16T00:00:00.000Z';
    await pass(opted, optedBox.transport, new Date(NOW.getTime() + REMINDER_DELAY_MS));
    expect(optedBox.sent).toHaveLength(1);
    expect(opted.tables.review_requests[0].status).toBe('skipped_opt_out');
  });

  it('does not email another shop whose flag is off', async () => {
    const db = fakeDb(baseTables({
      ro_status_events: [
        ...baseTables().ro_status_events,
        {
          repair_order_id: 'ro-2', shop_id: OTHER, new_status: 'Closed',
          created_at: '2026-12-14T09:00:00.000Z', vehicle: '2008 Civic', customer_name: 'Other Person',
        },
      ],
      repair_orders: [
        ...baseTables().repair_orders,
        { id: 'ro-2', status: 'Closed', customer_id: 'c2', customer_name: 'Other Person', vehicle: '2008 Civic' },
      ],
      customers: [
        ...baseTables().customers,
        { id: 'c2', name: 'Other Person', email: 'other@example.test', email_opt_out_at: null },
      ],
    }));
    const box = mailbox();
    await pass(db, box.transport);
    expect(box.sent.map(item => item.message.to)).toEqual(['sam@example.test']);
  });

  it('a missing review link sends nothing', async () => {
    const db = fakeDb(baseTables({
      shop_settings: [{ shop_id: SHOP, company_name: 'D1 Imports', google_review_url: 'http://insecure.example/review', email: '' }],
    }));
    const box = mailbox();
    const report = await pass(db, box.transport);
    expect(box.sent).toHaveLength(0);
    expect(report.shopsMissingUrl).toBe(1);
    expect(db.tables.review_requests).toHaveLength(0);
  });
});
