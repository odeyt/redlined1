/**
 * Job cards, for API v1 (docs/api/hermes-integration-audit.md).
 *
 * Reads the open cards and the closed archive, and opens a new card. It does
 * not edit, close or delete one.
 *
 * The staff screens keep their own path (services/jobCardService.ts), which
 * also runs browser-only hooks. What is written here matches what that path
 * writes for a card nobody has approved: Booked, Pending, no hours, no parts.
 *
 * One difference, on purpose: staff job cards also raise a repair order and a
 * parts quotation. This does neither. Staff open those once they have looked
 * at the car.
 */
import type { DomainDeps } from './db';
import { writeAuditEvent, AUDIT } from './audit';
import { requireCapability } from './context';
import { pageRange, type DocumentPage } from './documentQuery';

/** Closing a card moves its row from job_cards to closed_jobs. */
export type JobCardState = 'open' | 'closed';

export interface JobCardRecord {
  id: string;
  state: JobCardState;
  status: string;
  customer: string;
  vehicle: string;
  serviceType: string;
  technicians: string[];
  priority: string;
  notes: string;
  repairOrder: string | null;
  invoiceNumber: string | null;
  checkInDate: string | null;
  closedDate: string | null;
}

export interface JobCardQuery {
  state: JobCardState;
  /** ISO timestamp; cards checked in at or after it. */
  checkedInSince?: string;
  /** ISO timestamp; cards closed at or after it. */
  closedSince?: string;
  page: number;
  pageSize: number;
}

export interface JobCardInput {
  customerName: string;
  vehicle: string;
  serviceType: string;
  technicians: string[];
  concern: string;
}

function mapRow(row: Record<string, unknown>, state: JobCardState): JobCardRecord {
  const s = (v: unknown) => (v == null ? '' : String(v));
  return {
    id: s(row.id),
    state,
    status: s(row.status),
    customer: s(row.customer),
    vehicle: s(row.vehicle),
    serviceType: s(row.service_type),
    technicians: Array.isArray(row.technicians) ? (row.technicians as string[]) : [],
    priority: s(row.priority),
    notes: s(row.notes),
    repairOrder: (row.ro as string) || null,
    invoiceNumber: (row.invoice as string) || null,
    checkInDate: (row.check_in_date as string) || null,
    closedDate: (row.closed_date as string) || null,
  };
}

const TABLE: Record<JobCardState, string> = { open: 'job_cards', closed: 'closed_jobs' };

export function createJobCardDomain({ db, context }: DomainDeps) {
  async function listPage(q: JobCardQuery): Promise<DocumentPage<JobCardRecord>> {
    requireCapability(context, 'jobs.read', 'see job cards');
    const [from, to] = pageRange(q.page, q.pageSize);
    let query = db.from(TABLE[q.state]).select('*', { count: 'exact' }).in('shop_id', context.shopIds);
    if (q.checkedInSince) query = query.gte('check_in_date', q.checkedInSince);
    if (q.closedSince) query = query.gte('closed_date', q.closedSince);
    const { data, error, count } = await query
      .order('check_in_date', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to);
    if (error) throw error;
    const rows = ((data ?? []) as Record<string, unknown>[]).map(r => mapRow(r, q.state));
    return { rows, total: typeof count === 'number' ? count : rows.length };
  }

  /** Open or closed. Another shop's id returns null. */
  async function get(id: string): Promise<JobCardRecord | null> {
    requireCapability(context, 'jobs.read', 'see job cards');
    for (const state of ['open', 'closed'] as const) {
      const { data, error } = await db
        .from(TABLE[state]).select('*').eq('id', id).in('shop_id', context.shopIds).maybeSingle();
      if (error) throw error;
      if (data) return mapRow(data as Record<string, unknown>, state);
    }
    return null;
  }

  async function create(input: JobCardInput): Promise<JobCardRecord> {
    requireCapability(context, 'jobs.manage', 'open job cards');
    const id = `JC-${Date.now()}`;
    const { data, error } = await db
      .from('job_cards')
      .insert({
        id,
        shop_id: context.shopId,
        ro: null,
        invoice: null,
        customer: input.customerName,
        vehicle: input.vehicle,
        service_type: input.serviceType,
        channel: 'Shop bay',
        location: '',
        technicians: input.technicians,
        status: 'Booked',
        priority: 'Normal',
        approval: 'Pending',
        // Measurements, not guesses: empty until somebody records them.
        labor_hours: 0,
        parts_total: 0,
        workflow: ['Booked'],
        next_action: 'Request approval',
        check_in_date: new Date().toISOString(),
        notes: input.concern,
      })
      .select()
      .single();
    if (error) throw error;

    const card = mapRow(data as Record<string, unknown>, 'open');
    await writeAuditEvent(db, context, {
      action: AUDIT.jobCreated,
      entityType: 'job_card',
      entityId: card.id,
      after: {
        id: card.id, customer: card.customer, vehicle: card.vehicle,
        serviceType: card.serviceType, status: card.status,
      },
    });
    return card;
  }

  return { listPage, get, create };
}

export type JobCardDomain = ReturnType<typeof createJobCardDomain>;
