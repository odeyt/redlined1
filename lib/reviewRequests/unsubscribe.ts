/**
 * Public unsubscribe, used by the link in every review email.
 *
 * GET only reads. POST sets customers.email_opt_out_at. A bad token and a
 * missing customer look the same, and nothing here returns an email address.
 */
import { isUnsubscribeToken } from './token';

export interface UnsubscribeDb {
  from(table: string): unknown;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Chain = any;
type Row = Record<string, unknown>;

interface Result {
  data: Row[] | Row | null;
  error: { message?: string; code?: string } | null;
}

const table = (db: UnsubscribeDb, name: string) => db.from(name) as Chain;

async function one(query: PromiseLike<Result>): Promise<Row | null> {
  const res = await query;
  if (res.error) throw new Error('unsubscribe lookup failed');
  if (Array.isArray(res.data)) return res.data[0] ?? null;
  return res.data;
}

async function customerIdForToken(db: UnsubscribeDb, token: string): Promise<string | null> {
  if (!isUnsubscribeToken(token)) return null;
  const row = await one(
    table(db, 'customer_email_unsubscribe_tokens').select('customer_id').eq('token', token).maybeSingle(),
  );
  const id = row?.customer_id;
  return typeof id === 'string' && id ? id : null;
}

export async function unsubscribeState(
  db: UnsubscribeDb,
  token: string,
): Promise<'invalid' | 'ready' | 'already'> {
  const customerId = await customerIdForToken(db, token);
  if (!customerId) return 'invalid';
  const customer = await one(
    table(db, 'customers').select('id, email_opt_out_at').eq('id', customerId).maybeSingle(),
  );
  if (!customer) return 'invalid';
  return customer.email_opt_out_at ? 'already' : 'ready';
}

export async function applyUnsubscribe(
  db: UnsubscribeDb,
  token: string,
  nowIso: string,
): Promise<'invalid' | 'unsubscribed' | 'already'> {
  const customerId = await customerIdForToken(db, token);
  if (!customerId) return 'invalid';
  const customer = await one(
    table(db, 'customers').select('id, email_opt_out_at').eq('id', customerId).maybeSingle(),
  );
  if (!customer) return 'invalid';
  if (customer.email_opt_out_at) return 'already';
  const res: Result = await table(db, 'customers')
    .update({ email_opt_out_at: nowIso })
    .eq('id', customerId)
    .is('email_opt_out_at', null)
    .select('id');
  if (res.error) throw new Error('unsubscribe update failed');
  const rows = Array.isArray(res.data) ? res.data : [];
  return rows.length > 0 ? 'unsubscribed' : 'already';
}
