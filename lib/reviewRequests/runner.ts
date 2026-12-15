/**
 * One pass of Google review requests.
 *
 * For each shop whose review_requests flag is on and whose Google review
 * link is set: repair orders that reached Complete or Closed after that
 * flag row's updated_at get one email. Three days later, if the order is
 * still finished and the customer has not opted out, they get one reminder.
 * Then nothing else. Orders that finished earlier are not backfilled.
 *
 * The report is counts only. No names, addresses, or tokens.
 */
import 'server-only';
import type { FeatureFlag } from '@/lib/featureFlags/types';
import type { MailTransport, OutboundEmail, SendResult } from '@/lib/trialTips/runner';
import {
  decideReviewRequest,
  isUsableEmail,
  REMINDER_DELAY_MS,
  type ExistingReviewRequest,
  type ReviewDecision,
} from './eligibility';
import {
  explicitlyEnabledShopIds,
  globalReviewFlagOn,
  REVIEW_REQUESTS_FLAG,
  reviewFlagOn,
  winningReviewFlag,
} from './flag';
import { firstNameOf, renderReviewEmail, vehicleLabel, type ReviewEmailKind } from './copy';
import { isGoogleReviewUrl } from './url';
import { newUnsubscribeToken } from './token';

export interface ReviewDb {
  from(table: string): unknown;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Chain = any;
type Row = Record<string, unknown>;

interface Result {
  data: Row[] | Row | null;
  error: { message?: string; code?: string } | null;
}

const FROM_ADDRESS = 'noreply@redlined1.com';
const MAX_SENDS = 100;

const table = (db: ReviewDb, name: string) => db.from(name) as Chain;
const str = (v: unknown) => (v == null ? '' : String(v));

function scrub(message: string): string {
  return message.replace(/[^\s@<>"'()]+@[^\s@<>"'()]+/g, '[address]').slice(0, 180);
}

async function rows(query: PromiseLike<Result>): Promise<Row[]> {
  const res = await query;
  if (res.error) {
    console.error('[review-requests]', scrub(res.error.message ?? 'query failed'));
    throw new Error('review request query failed');
  }
  return Array.isArray(res.data) ? res.data : [];
}

async function one(query: PromiseLike<Result>): Promise<Row | null> {
  const res = await query;
  if (res.error) {
    console.error('[review-requests]', scrub(res.error.message ?? 'query failed'));
    throw new Error('review request query failed');
  }
  if (Array.isArray(res.data)) return res.data[0] ?? null;
  return res.data;
}

export interface ReviewRequestReport {
  blockers: string[];
  shopsEnabled: number;
  shopsMissingUrl: number;
  sent: number;
  reminded: number;
  skippedNoEmail: number;
  skippedOptOut: number;
  skippedReopened: number;
  failed: number;
  alreadyHandled: number;
}

function emptyReport(): ReviewRequestReport {
  return {
    blockers: [],
    shopsEnabled: 0,
    shopsMissingUrl: 0,
    sent: 0,
    reminded: 0,
    skippedNoEmail: 0,
    skippedOptOut: 0,
    skippedReopened: 0,
    failed: 0,
    alreadyHandled: 0,
  };
}

function countSkip(report: ReviewRequestReport, status: string): void {
  if (status === 'skipped_no_email') report.skippedNoEmail += 1;
  else if (status === 'skipped_opt_out') report.skippedOptOut += 1;
  else if (status === 'skipped_reopened') report.skippedReopened += 1;
}

function fromHeader(shopName: string): string {
  const clean = shopName.replace(/[\r\n<>",]/g, '').trim().slice(0, 80) || 'Your shop';
  return `${clean} <${FROM_ADDRESS}>`;
}

function replyTo(email: string): string {
  return isUsableEmail(email) ? email.trim() : FROM_ADDRESS;
}

export async function runReviewRequests(opts: {
  db: ReviewDb;
  transport: MailTransport | null;
  appUrl: string | null;
  now?: Date;
}): Promise<ReviewRequestReport> {
  const now = opts.now ?? new Date();
  const report = emptyReport();
  const flagResult: Result = await table(opts.db, 'feature_flags').select('*').eq('flag_key', REVIEW_REQUESTS_FLAG);
  if (flagResult.error) {
    const code = flagResult.error.code ?? '';
    const message = flagResult.error.message ?? '';
    // Migration not applied yet: do nothing rather than error on every tick.
    if (code === '42P01' || code === 'PGRST205' || /does not exist/i.test(message)) return report;
    console.error('[review-requests]', scrub(message));
    throw new Error('review request query failed');
  }
  const flagRows = (Array.isArray(flagResult.data) ? flagResult.data : []) as unknown as FeatureFlag[];

  const shopIds = new Set(explicitlyEnabledShopIds(flagRows));
  if (globalReviewFlagOn(flagRows)) {
    const settings = await rows(table(opts.db, 'shop_settings').select('shop_id, google_review_url'));
    for (const row of settings) {
      if (isGoogleReviewUrl(str(row.google_review_url))) shopIds.add(str(row.shop_id));
    }
  }

  const enabledShops = [...shopIds].filter(id => id && reviewFlagOn(flagRows, id));
  if (enabledShops.length === 0) return report;

  if (!opts.appUrl || !opts.transport) {
    report.blockers.push(opts.appUrl ? 'mail transport is not configured' : 'site url is not configured');
    return report;
  }

  for (const shopId of enabledShops) {
    if (report.sent + report.reminded >= MAX_SENDS) break;
    await runShop({
      db: opts.db,
      transport: opts.transport,
      appUrl: opts.appUrl,
      now,
      report,
      shopId,
      flags: flagRows,
    });
  }
  return report;
}

async function runShop(ctx: {
  db: ReviewDb;
  transport: MailTransport;
  appUrl: string;
  now: Date;
  report: ReviewRequestReport;
  shopId: string;
  flags: FeatureFlag[];
}): Promise<void> {
  const winner = winningReviewFlag(ctx.flags, ctx.shopId);
  const cutoff = winner?.enabled ? winner.updated_at : '';
  if (!cutoff) return;

  const shop = await one(table(ctx.db, 'shops').select('id, name, archived_at').eq('id', ctx.shopId));
  if (!shop || shop.archived_at) return;

  const settings = await one(
    table(ctx.db, 'shop_settings')
      .select('company_name, google_review_url, phone, email')
      .eq('shop_id', ctx.shopId),
  );
  const reviewUrl = str(settings?.google_review_url).trim();
  if (!isGoogleReviewUrl(reviewUrl)) {
    ctx.report.shopsMissingUrl += 1;
    return;
  }
  ctx.report.shopsEnabled += 1;

  const events = await rows(
    table(ctx.db, 'ro_status_events')
      .select('repair_order_id, created_at, vehicle, customer_name')
      .eq('shop_id', ctx.shopId)
      .in('new_status', ['Complete', 'Closed'])
      .gte('created_at', cutoff)
      .order('created_at', { ascending: false })
      .limit(1000),
  );
  const latest = new Map<string, Row>();
  for (const event of events) {
    const id = str(event.repair_order_id);
    if (id && !latest.has(id)) latest.set(id, event);
  }

  const known = latest.size
    ? await rows(table(ctx.db, 'review_requests').select('*').in('repair_order_id', [...latest.keys()]))
    : [];
  const openSent = await rows(
    table(ctx.db, 'review_requests').select('*').eq('shop_id', ctx.shopId).eq('status', 'sent').limit(500),
  );
  const byRo = new Map<string, Row>();
  for (const row of [...known, ...openSent]) byRo.set(str(row.repair_order_id), row);

  const roIds = [...new Set([...latest.keys(), ...openSent.map(r => str(r.repair_order_id))].filter(Boolean))];
  if (roIds.length === 0) return;

  const orders = await rows(
    table(ctx.db, 'repair_orders')
      .select('id, status, customer_id, customer_name, vehicle')
      .in('id', roIds),
  );
  const orderById = new Map(orders.map(r => [str(r.id), r]));
  const customerIds = [...new Set(orders.map(r => str(r.customer_id)).filter(Boolean))];
  const customers = customerIds.length
    ? await rows(
      table(ctx.db, 'customers').select('id, name, email, email_opt_out_at').in('id', customerIds),
    )
    : [];
  const customerById = new Map(customers.map(c => [str(c.id), c]));

  const shopName = str(settings?.company_name).trim() || str(shop.name).trim() || 'our shop';
  const shopEmail = str(settings?.email);

  const work: { roId: string; event: Row | null; existing: Row | null }[] = [];
  const seen = new Set<string>();
  const newestFirst = [...latest.entries()].sort((a, b) => str(a[1].created_at).localeCompare(str(b[1].created_at)));
  for (const [roId, event] of newestFirst) {
    seen.add(roId);
    work.push({ roId, event, existing: byRo.get(roId) ?? null });
  }
  for (const row of openSent) {
    const roId = str(row.repair_order_id);
    if (seen.has(roId)) continue;
    work.push({ roId, event: latest.get(roId) ?? null, existing: row });
  }

  for (const item of work) {
    if (ctx.report.sent + ctx.report.reminded >= MAX_SENDS) return;
    const order = orderById.get(item.roId);
    const customer = order ? customerById.get(str(order.customer_id)) : undefined;
    const existing = item.existing ? toExisting(item.existing) : null;
    const decision = decideReviewRequest({
      flagOn: true,
      hasReviewUrl: true,
      finishAt: item.event ? str(item.event.created_at) : null,
      currentStatus: order ? str(order.status) : null,
      email: customer ? str(customer.email) : null,
      optedOut: Boolean(customer?.email_opt_out_at),
      existing,
      now: ctx.now.toISOString(),
    });
    await applyDecision({
      ...ctx,
      decision,
      roId: item.roId,
      existingId: item.existing ? str(item.existing.id) : null,
      customerId: order ? str(order.customer_id) : '',
      customerName: str(customer?.name) || str(order?.customer_name) || str(item.event?.customer_name),
      vehicle: str(order?.vehicle) || str(item.event?.vehicle),
      shopName,
      shopEmail,
      reviewUrl,
    });
  }
}

function toExisting(row: Row): ExistingReviewRequest {
  return {
    status: str(row.status),
    initial_sent_at: row.initial_sent_at ? str(row.initial_sent_at) : null,
    reminder_sent_at: row.reminder_sent_at ? str(row.reminder_sent_at) : null,
    reminder_due_at: row.reminder_due_at ? str(row.reminder_due_at) : null,
    created_at: str(row.created_at),
  };
}

async function applyDecision(ctx: {
  db: ReviewDb;
  transport: MailTransport;
  appUrl: string;
  now: Date;
  report: ReviewRequestReport;
  shopId: string;
  decision: ReviewDecision;
  roId: string;
  existingId: string | null;
  customerId: string;
  customerName: string;
  vehicle: string;
  shopName: string;
  shopEmail: string;
  reviewUrl: string;
}): Promise<void> {
  const { decision, report } = ctx;
  if (decision.kind === 'ignore') return;

  if (decision.kind === 'insert') {
    const inserted = await insertRow(ctx.db, blankRequest(ctx, decision.status, decision.skipReason));
    if (inserted === 'duplicate') report.alreadyHandled += 1;
    else countSkip(report, decision.status);
    return;
  }

  if (decision.kind === 'update') {
    if (!ctx.existingId) return;
    const res: Result = await table(ctx.db, 'review_requests')
      .update({ status: decision.status, skip_reason: decision.skipReason })
      .eq('id', ctx.existingId)
      .select('id');
    if (res.error) throw new Error('review request query failed');
    countSkip(report, decision.status);
    return;
  }

  const kind: ReviewEmailKind = decision.kind === 'send_reminder' ? 'reminder' : 'initial';
  await sendOne(ctx, kind);
}

function blankRequest(
  ctx: { shopId: string; roId: string; customerId: string; now: Date },
  status: string,
  skipReason: string | null,
): Row {
  return {
    shop_id: ctx.shopId,
    repair_order_id: ctx.roId,
    customer_id: ctx.customerId || null,
    status,
    skip_reason: skipReason,
    initial_sent_at: null,
    reminder_due_at: null,
    reminder_sent_at: null,
    created_at: ctx.now.toISOString(),
  };
}

async function insertRow(db: ReviewDb, values: Row): Promise<string | 'duplicate'> {
  const res: Result = await table(db, 'review_requests').insert(values).select('id');
  if (res.error?.code === '23505') return 'duplicate';
  if (res.error) throw new Error('review request query failed');
  const id = Array.isArray(res.data) ? str(res.data[0]?.id) : '';
  if (!id) throw new Error('review request query failed');
  return id;
}

async function sendOne(ctx: {
  db: ReviewDb;
  transport: MailTransport;
  appUrl: string;
  now: Date;
  report: ReviewRequestReport;
  shopId: string;
  roId: string;
  existingId: string | null;
  customerId: string;
  customerName: string;
  vehicle: string;
  shopName: string;
  shopEmail: string;
  reviewUrl: string;
}, kind: ReviewEmailKind): Promise<void> {
  if (!ctx.customerId) {
    ctx.report.skippedNoEmail += 1;
    return;
  }

  let requestId = ctx.existingId;
  if (!requestId) {
    const inserted = await insertRow(ctx.db, blankRequest(ctx, 'pending', null));
    if (inserted === 'duplicate') {
      ctx.report.alreadyHandled += 1;
      return;
    }
    requestId = inserted;
  }

  const claimed = kind === 'reminder'
    ? await claimReminder(ctx.db, requestId, ctx.now)
    : await claimInitial(ctx.db, requestId, ctx.now);
  if (!claimed) {
    ctx.report.alreadyHandled += 1;
    return;
  }

  const fresh = await one(
    table(ctx.db, 'customers').select('id, name, email, email_opt_out_at').eq('id', ctx.customerId),
  );
  if (!fresh || fresh.email_opt_out_at || !isUsableEmail(str(fresh.email))) {
    const status = fresh?.email_opt_out_at ? 'skipped_opt_out' : 'skipped_no_email';
    await releaseClaim(ctx.db, requestId, kind, status, status === 'skipped_opt_out' ? 'opt_out' : 'no_email');
    countSkip(ctx.report, status);
    return;
  }

  const token = await ensureToken(ctx.db, ctx.customerId);
  if (!token) {
    await releaseClaim(ctx.db, requestId, kind, 'failed', 'token_failed');
    ctx.report.failed += 1;
    return;
  }

  const unsubscribeUrl = `${ctx.appUrl}/api/review-requests/unsubscribe?token=${encodeURIComponent(token)}`;
  let message: OutboundEmail;
  try {
    const rendered = renderReviewEmail({
      kind,
      firstName: firstNameOf(str(fresh.name) || ctx.customerName),
      shopName: ctx.shopName,
      vehicle: vehicleLabel(ctx.vehicle),
      reviewUrl: ctx.reviewUrl,
      unsubscribeUrl,
    });
    message = {
      from: fromHeader(ctx.shopName),
      to: str(fresh.email).trim(),
      replyTo: replyTo(ctx.shopEmail),
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      headers: {
        'List-Unsubscribe': `<${unsubscribeUrl}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
      tags: [
        { name: 'campaign', value: 'review_request' },
        { name: 'kind', value: kind },
      ],
    };
  } catch {
    await releaseClaim(ctx.db, requestId, kind, 'failed', 'render_failed');
    ctx.report.failed += 1;
    return;
  }

  let result: SendResult;
  try {
    result = await ctx.transport.send(message, `review-request/${ctx.roId}/${kind}`);
  } catch {
    result = { ok: false, certainty: 'uncertain', message: 'send threw' };
  }

  if (result.ok) {
    if (kind === 'reminder') ctx.report.reminded += 1;
    else ctx.report.sent += 1;
    return;
  }

  if (result.certainty === 'rejected') {
    await releaseClaim(ctx.db, requestId, kind, 'failed', 'send_rejected');
  } else if (kind === 'initial') {
    // Keep initial_sent_at so a later pass does not send a second copy.
    await table(ctx.db, 'review_requests')
      .update({ status: 'failed', skip_reason: 'send_uncertain' })
      .eq('id', requestId);
  }
  ctx.report.failed += 1;
}

async function claimInitial(db: ReviewDb, id: string, now: Date): Promise<boolean> {
  const due = new Date(now.getTime() + REMINDER_DELAY_MS).toISOString();
  const res: Result = await table(db, 'review_requests')
    .update({
      status: 'sent',
      initial_sent_at: now.toISOString(),
      reminder_due_at: due,
      reminder_sent_at: null,
      skip_reason: null,
    })
    .eq('id', id)
    .in('status', ['pending', 'failed', 'skipped_reopened'])
    .is('initial_sent_at', null)
    .select('id');
  if (res.error) throw new Error('review request query failed');
  return Array.isArray(res.data) && res.data.length > 0;
}

async function claimReminder(db: ReviewDb, id: string, now: Date): Promise<boolean> {
  const res: Result = await table(db, 'review_requests')
    .update({ status: 'reminded', reminder_sent_at: now.toISOString(), skip_reason: null })
    .eq('id', id)
    .eq('status', 'sent')
    .is('reminder_sent_at', null)
    .select('id');
  if (res.error) throw new Error('review request query failed');
  return Array.isArray(res.data) && res.data.length > 0;
}

/**
 * Nothing was delivered.
 * An initial failure clears the send timestamps so it can be retried.
 * A reminder failure goes back to `sent` and keeps the initial send, so the
 * initial email is not sent again. Opt-out and no-email stop either way.
 */
async function releaseClaim(
  db: ReviewDb,
  id: string,
  kind: ReviewEmailKind,
  status: string,
  skipReason: string,
): Promise<void> {
  const patch: Row = kind === 'reminder'
    ? {
        status: status === 'failed' ? 'sent' : status,
        skip_reason: skipReason,
        reminder_sent_at: null,
      }
    : {
        status,
        skip_reason: skipReason,
        initial_sent_at: null,
        reminder_due_at: null,
        reminder_sent_at: null,
      };
  const res: Result = await table(db, 'review_requests').update(patch).eq('id', id).select('id');
  if (res.error) throw new Error('review request query failed');
}

async function ensureToken(db: ReviewDb, customerId: string): Promise<string | null> {
  const existing = await one(
    table(db, 'customer_email_unsubscribe_tokens').select('token').eq('customer_id', customerId).maybeSingle(),
  );
  if (existing?.token) return str(existing.token);
  const token = newUnsubscribeToken();
  const res: Result = await table(db, 'customer_email_unsubscribe_tokens')
    .insert({ customer_id: customerId, token, created_at: new Date().toISOString() })
    .select('token');
  if (res.error?.code === '23505') {
    const again = await one(
      table(db, 'customer_email_unsubscribe_tokens').select('token').eq('customer_id', customerId).maybeSingle(),
    );
    return again?.token ? str(again.token) : null;
  }
  if (res.error) return null;
  const saved = Array.isArray(res.data) ? str(res.data[0]?.token) : '';
  return saved || null;
}
