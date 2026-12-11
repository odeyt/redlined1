/**
 * Query parsing and public shapes for the shop-ops endpoints: job cards,
 * repair orders, payments. Pure, so each rule is tested directly.
 *
 * A bad value is refused (422), never ignored: a bot that misspells a filter
 * and gets everything back would report the wrong numbers.
 */
import { ApiError } from './errors';
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, isCustomerId, money } from './documents';
import { REPAIR_ORDER_STATUSES, type RepairOrderQuery, type RepairOrderRecord } from '@/lib/domain/repairOrders';
import type { JobCardQuery, JobCardRecord } from '@/lib/domain/jobCards';
import type { DomainPayment } from '@/lib/domain/payments';

function invalid(reason: string): never {
  throw new ApiError('VALIDATION_FAILED', { reason });
}

function only(url: URL, allowed: readonly string[]): void {
  for (const name of url.searchParams.keys()) {
    if (!allowed.includes(name)) invalid(`Unknown filter "${name}". Use: ${allowed.join(', ')}.`);
  }
}

function paging(url: URL): { page: number; pageSize: number } {
  const whole = (name: string, fallback: number, max: number) => {
    const raw = url.searchParams.get(name);
    if (raw === null) return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > max) invalid(`${name} must be a whole number from 1 to ${max}.`);
    return n;
  };
  return { page: whole('page', 1, 100_000), pageSize: whole('page_size', DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE) };
}

function since(url: URL, name: string): string | undefined {
  const raw = url.searchParams.get(name);
  if (raw === null) return undefined;
  const t = Date.parse(raw);
  if (!raw.trim() || Number.isNaN(t)) invalid(`${name} must be an ISO 8601 date or timestamp.`);
  return new Date(t).toISOString();
}

export function parseJobCardQuery(url: URL): JobCardQuery {
  only(url, ['state', 'checked_in_since', 'closed_since', 'page', 'page_size']);
  const state = url.searchParams.get('state') ?? 'open';
  if (state !== 'open' && state !== 'closed') invalid('state must be open or closed.');
  return {
    state,
    checkedInSince: since(url, 'checked_in_since'),
    closedSince: since(url, 'closed_since'),
    ...paging(url),
  };
}

export function parseRepairOrderQuery(url: URL): RepairOrderQuery {
  only(url, ['status', 'customer_id', 'opened_since', 'closed_since', 'page', 'page_size']);
  const status = url.searchParams.get('status');
  let stored: string | undefined;
  if (status !== null) {
    stored = status === 'active' ? 'active' : REPAIR_ORDER_STATUSES[status];
    if (!stored) invalid(`status must be one of: active, ${Object.keys(REPAIR_ORDER_STATUSES).join(', ')}.`);
  }
  const customerId = url.searchParams.get('customer_id') ?? undefined;
  if (customerId !== undefined && !isCustomerId(customerId)) invalid('customer_id must be a customer id, such as C-1789703178771.');
  return {
    status: stored, customerId,
    openedSince: since(url, 'opened_since'),
    closedSince: since(url, 'closed_since'),
    ...paging(url),
  };
}

export function parsePaymentQuery(url: URL): { paidSince?: string; page: number; pageSize: number } {
  only(url, ['paid_since', 'page', 'page_size']);
  return { paidSince: since(url, 'paid_since'), ...paging(url) };
}

export function presentJobCard(j: JobCardRecord) {
  return {
    id: j.id,
    state: j.state,
    status: j.status,
    customer_name: j.customer,
    vehicle: j.vehicle,
    service_type: j.serviceType,
    concern: j.notes,
    technicians: j.technicians,
    priority: j.priority,
    repair_order: j.repairOrder,
    invoice_number: j.invoiceNumber,
    checked_in_at: j.checkInDate,
    closed_at: j.closedDate,
  };
}

export function presentRepairOrder(r: RepairOrderRecord) {
  return {
    id: r.id,
    number: r.number,
    status: r.status.trim().toLowerCase().replace(/\s+/g, '_'),
    job_card_id: r.jobCardId,
    invoice_number: r.invoiceNumber,
    customer_id: r.customerId,
    customer_name: r.customerName,
    vehicle: r.vehicle,
    concern: r.concern,
    cause: r.cause,
    correction: r.correction,
    technician: r.technician,
    opened_at: r.openedDate,
    closed_at: r.closedDate,
  };
}

/** Reversals keep their negative amount, so adding the amounts gives the net. */
export function presentPayment(p: DomainPayment) {
  return {
    id: p.id,
    type: p.entryType,
    invoice_number: p.invoiceNumber || null,
    customer_name: p.customerName,
    amount: money(p.amount),
    currency: p.currency,
    method: p.method,
    paid_at: p.paymentDate || null,
    reverses_payment_id: p.reversesPaymentId,
  };
}
