/**
 * Signed-out access for the unsubscribe page and the cron route.
 * The cron test mocks the sender, so Resend is never called.
 */
import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';

jest.mock('@supabase/ssr', () => ({ createServerClient: jest.fn() }));

const runReviewRequests = jest.fn();
jest.mock('@/lib/reviewRequests/runner', () => ({
  runReviewRequests: (...args: unknown[]) => runReviewRequests(...args),
}));

const reviewAdminDb = jest.fn();
jest.mock('@/lib/reviewRequests/adminDb', () => ({
  reviewAdminDb: () => reviewAdminDb(),
}));

jest.mock('@/lib/reviewRequests/mail', () => ({
  reviewMailTransport: jest.fn(() => ({ send: async () => { throw new Error('resend must not be called'); } })),
}));

import { isReviewRequestPublicPath } from '@/proxy';
import { cronAuthorized } from '../cronAuth';
import { applyUnsubscribe, unsubscribeState } from '../unsubscribe';
import { GET } from '@/app/api/cron/review-requests/route';

type Row = Record<string, unknown>;

function fakeDb(tables: Record<string, Row[]>) {
  return {
    tables,
    from(name: string) {
      const filters: ((row: Row) => boolean)[] = [];
      let payload: Row | null = null;
      let writing = false;
      let asOne = false;
      const run = () => {
        const all = (tables[name] ??= []);
        let hit = all.filter(row => filters.every(fn => fn(row)));
        if (writing && payload) hit.forEach(row => Object.assign(row, payload));
        if (asOne) return { data: hit[0] ? { ...hit[0] } : null, error: null };
        return { data: hit.map(row => ({ ...row })), error: null };
      };
      const query = {
        select: () => query,
        update: (values: Row) => { writing = true; payload = values; return query; },
        eq: (column: string, value: unknown) => { filters.push(row => row[column] === value); return query; },
        is: (column: string, value: null) => { filters.push(row => (row[column] ?? null) === value); return query; },
        maybeSingle: () => { asOne = true; return query; },
        then: (ok: (value: unknown) => unknown, bad?: (err: unknown) => unknown) => Promise.resolve(run()).then(ok, bad),
      };
      return query;
    },
  };
}

const TOKEN = 'abcdefghijklmnopqrstuvwxyz0123456789_-ABCDE';

describe('proxy exact paths', () => {
  it('opens only the unsubscribe page and the cron route', () => {
    expect(isReviewRequestPublicPath('/api/review-requests/unsubscribe')).toBe(true);
    expect(isReviewRequestPublicPath('/api/review-requests/unsubscribe/')).toBe(true);
    expect(isReviewRequestPublicPath('/api/cron/review-requests')).toBe(true);
    expect(isReviewRequestPublicPath('/api/cron/review-requests/')).toBe(true);
    for (const blocked of [
      '/api/review-requests',
      '/api/review-requests/',
      '/api/review-requests/unsubscribe/extra',
      '/api/review-requests/send',
      '/api/cron',
      '/api/cron/review-requests/now',
      '/api/cron/review-request',
      '/unsubscribe',
    ]) {
      expect([blocked, isReviewRequestPublicPath(blocked)]).toEqual([blocked, false]);
    }
  });

  it('answers those paths before a session lookup, and does not prefix-match them', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'proxy.ts'), 'utf8');
    const fn = src.slice(src.indexOf('export async function proxy'));
    expect(fn.indexOf('isReviewRequestPublicPath(')).toBeLessThan(fn.indexOf('createServerClient('));
    const list = src.slice(src.indexOf('const PUBLIC_PATHS'), src.indexOf('];', src.indexOf('const PUBLIC_PATHS')));
    expect(list).not.toContain('/api/review-requests');
    expect(list).not.toContain('/api/cron/review-requests');
  });
});

describe('unsubscribe', () => {
  function dbFor(optedOut: string | null = null) {
    return fakeDb({
      customer_email_unsubscribe_tokens: [{ customer_id: 'c1', token: TOKEN }],
      customers: [{ id: 'c1', email: 'sam@example.test', email_opt_out_at: optedOut }],
    });
  }

  it('GET state does not opt the customer out', async () => {
    const db = dbFor();
    expect(await unsubscribeState(db, TOKEN)).toBe('ready');
    expect(db.tables.customers[0].email_opt_out_at).toBeNull();
  });

  it('POST sets email_opt_out_at once', async () => {
    const db = dbFor();
    expect(await applyUnsubscribe(db, TOKEN, '2026-12-15T00:00:00.000Z')).toBe('unsubscribed');
    expect(db.tables.customers[0].email_opt_out_at).toBe('2026-12-15T00:00:00.000Z');
    expect(await applyUnsubscribe(db, TOKEN, '2026-12-16T00:00:00.000Z')).toBe('already');
    expect(db.tables.customers[0].email_opt_out_at).toBe('2026-12-15T00:00:00.000Z');
  });

  it('a bad token changes nothing', async () => {
    const db = dbFor();
    expect(await unsubscribeState(db, 'nope')).toBe('invalid');
    expect(await applyUnsubscribe(db, 'nope', '2026-12-15T00:00:00.000Z')).toBe('invalid');
    expect(db.tables.customers[0].email_opt_out_at).toBeNull();
  });

  it('the route GET handler does not apply the opt-out', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'app/api/review-requests/unsubscribe/route.ts'), 'utf8');
    const getFn = src.slice(src.indexOf('export async function GET'), src.indexOf('export async function POST'));
    expect(getFn).toContain('unsubscribeState');
    expect(getFn).not.toContain('applyUnsubscribe');
  });
});

describe('cron route', () => {
  const env = process.env;
  const saved = { secret: env.CRON_SECRET, resend: env.RESEND_API_KEY };

  beforeEach(() => {
    runReviewRequests.mockReset();
    reviewAdminDb.mockReset();
    runReviewRequests.mockResolvedValue({ sent: 0, reminded: 0, blockers: [] });
    delete process.env.RESEND_API_KEY;
  });

  afterAll(() => {
    if (saved.secret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = saved.secret;
    if (saved.resend === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = saved.resend;
  });

  function call(auth?: string) {
    const headers = new Headers();
    if (auth) headers.set('authorization', auth);
    return GET(new NextRequest('https://redlined1.com/api/cron/review-requests', { headers }));
  }

  it('refuses a call when CRON_SECRET is missing or wrong', async () => {
    delete process.env.CRON_SECRET;
    expect((await call('Bearer anything')).status).toBe(401);
    process.env.CRON_SECRET = 'test-cron-secret';
    expect((await call('Bearer wrong-secret-value')).status).toBe(401);
    expect(runReviewRequests).not.toHaveBeenCalled();
  });

  it('accepts the bearer secret and still does not call Resend itself', async () => {
    process.env.CRON_SECRET = 'test-cron-secret';
    reviewAdminDb.mockReturnValue({ from() { throw new Error('runner is mocked'); } });
    const res = await call('Bearer test-cron-secret');
    expect(res.status).toBe(200);
    expect(runReviewRequests).toHaveBeenCalledTimes(1);
    const body = await res.json();
    expect(body.sent).toBe(0);
  });

  it('cronAuthorized compares the bearer and fails closed without a secret', () => {
    expect(cronAuthorized('Bearer test-cron-secret', 'test-cron-secret')).toBe(true);
    expect(cronAuthorized('Bearer test-cron-secret', 'other-cron-secret')).toBe(false);
    expect(cronAuthorized('Bearer test-cron-secret', '')).toBe(false);
    expect(cronAuthorized(null, undefined)).toBe(false);
  });
});

describe('the schedule is not turned on', () => {
  it('does not register a Vercel cron for review requests', () => {
    const file = path.join(process.cwd(), 'vercel.json');
    if (!fs.existsSync(file)) return;
    const json = JSON.parse(fs.readFileSync(file, 'utf8')) as { crons?: unknown };
    expect(JSON.stringify(json.crons ?? [])).not.toContain('review-requests');
  });
});
