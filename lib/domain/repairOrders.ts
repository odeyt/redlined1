/**
 * Repair orders, read only, for API v1
 * (docs/api/hermes-integration-audit.md).
 *
 * What the shop keeps to itself is never mapped, so it cannot be returned:
 * labor rate, part costs, flat-rate cost and suggested hours.
 */
import type { DomainDeps } from './db';
import { requireCapability } from './context';
import { pageRange, type DocumentPage } from './documentQuery';

export interface RepairOrderRecord {
  id: string;
  number: string;
  jobCardId: string | null;
  invoiceNumber: string | null;
  customerId: string | null;
  customerName: string;
  vehicle: string;
  status: string;
  concern: string;
  cause: string;
  correction: string;
  technician: string;
  openedDate: string | null;
  closedDate: string | null;
}

/** The app's statuses; API name → stored value. */
export const REPAIR_ORDER_STATUSES: Record<string, string> = {
  open: 'Open',
  in_progress: 'In Progress',
  pending_parts: 'Pending Parts',
  pending_approval: 'Pending Approval',
  complete: 'Complete',
  closed: 'Closed',
  void: 'Void',
};

export interface RepairOrderQuery {
  /** A stored status, or 'active': everything not Complete, Closed or Void. */
  status?: string;
  customerId?: string;
  openedSince?: string;
  closedSince?: string;
  page: number;
  pageSize: number;
}

const FINISHED = '("Complete","Closed","Void")';

function mapRow(row: Record<string, unknown>): RepairOrderRecord {
  const s = (v: unknown) => (v == null ? '' : String(v));
  return {
    id: s(row.id),
    number: s(row.ro_number),
    jobCardId: (row.job_card_id as string) || null,
    invoiceNumber: (row.invoice_number as string) || null,
    customerId: (row.customer_id as string) || null,
    customerName: s(row.customer_name),
    vehicle: s(row.vehicle),
    status: s(row.status) || 'Open',
    concern: s(row.concern),
    cause: s(row.cause),
    correction: s(row.correction),
    technician: s(row.technician),
    openedDate: (row.opened_date as string) || null,
    closedDate: (row.closed_date as string) || null,
  };
}

export function createRepairOrderDomain({ db, context }: DomainDeps) {
  async function listPage(q: RepairOrderQuery): Promise<DocumentPage<RepairOrderRecord>> {
    requireCapability(context, 'repair_orders.read', 'see repair orders');
    const [from, to] = pageRange(q.page, q.pageSize);
    let query = db.from('repair_orders').select('*', { count: 'exact' }).in('shop_id', context.shopIds);
    if (q.status === 'active') query = query.not('status', 'in', FINISHED);
    else if (q.status) query = query.eq('status', q.status);
    if (q.customerId) query = query.eq('customer_id', q.customerId);
    if (q.openedSince) query = query.gte('opened_date', q.openedSince);
    if (q.closedSince) query = query.gte('closed_date', q.closedSince);
    const { data, error, count } = await query
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to);
    if (error) throw error;
    const rows = ((data ?? []) as Record<string, unknown>[]).map(mapRow);
    return { rows, total: typeof count === 'number' ? count : rows.length };
  }

  return { listPage };
}
