import { supabase } from '@/lib/supabase';
import { recordAudit } from '@/lib/domain/auditFromBrowser';
import { AUDIT } from '@/lib/domain/audit';
import { getShopId, getShopIds } from '@/lib/shopStore';

export interface StageHistoryEntry {
  stage: string; label: string; icon: string;
  advancedAt: string; notifiedSms: boolean; notifiedEmail: boolean;
}

export interface JobCardFull {
  id: string;
  ro: string | null;
  invoice: string | null;
  customer: string;
  vehicle: string;
  serviceType: string;
  channel: string;
  location: string;
  technicians: string[];
  status: string;
  priority: string;
  approval: string;
  laborHours: number;
  partsTotal: number;
  workflow: string[];
  nextAction: string;
  checkInDate: string;
  closedDate: string | null;
  statusToken: string | null;
  repairStage: string;
  stageHistory: StageHistoryEntry[];
  customerPhone: string;
  customerEmail: string;
  notes: string;
}

function toJob(row: Record<string, unknown>): JobCardFull {
  return {
    id: row.id as string,
    ro: row.ro as string | null,
    invoice: row.invoice as string | null,
    customer: row.customer as string,
    vehicle: row.vehicle as string,
    serviceType: row.service_type as string,
    channel: row.channel as string,
    location: row.location as string,
    technicians: (row.technicians as string[]) ?? [],
    status: row.status as string,
    priority: row.priority as string,
    approval: row.approval as string,
    laborHours: Number(row.labor_hours ?? 0),
    partsTotal: Number(row.parts_total ?? 0),
    workflow: (row.workflow as string[]) ?? [],
    nextAction: row.next_action as string,
    checkInDate: row.check_in_date as string,
    closedDate: row.closed_date as string | null,
    statusToken: (row.status_token as string) || null,
    repairStage: (row.repair_stage as string) || 'checked_in',
    stageHistory: (row.stage_history as StageHistoryEntry[]) ?? [],
    customerPhone: (row.customer_phone as string) || '',
    customerEmail: (row.customer_email as string) || '',
    notes: (row.notes as string) || '',
  };
}

export async function fetchJobCards(): Promise<JobCardFull[]> {
  const { data, error } = await supabase
    .from('job_cards')
    .select('*')
    .in('shop_id', getShopIds())
    .order('check_in_date', { ascending: false });
  if (error) throw error;
  return (data ?? []).map(toJob);
}

export async function fetchClosedJobs(): Promise<JobCardFull[]> {
  const { data, error } = await supabase
    .from('closed_jobs')
    .select('*')
    .in('shop_id', getShopIds())
    .order('closed_date', { ascending: false });
  // If the shop_id column doesn't exist yet (pre-migration), return empty rather than crashing
  if (error) {
    if (error.message?.includes('shop_id')) return [];
    throw error;
  }
  return (data ?? []).map(toJob);
}

/**
 * One job card by id, or null when it is not this shop's.
 *
 * Wanted by any caller holding an id it may or may not have created already:
 * completing an inspection a second time has to find the first job card
 * rather than raise another. fetchJobCards() would pull the whole list to
 * answer that.
 */
export async function fetchJobCardById(id: string): Promise<JobCardFull | null> {
  const { data, error } = await supabase
    .from('job_cards').select('*').eq('id', id).in('shop_id', getShopIds()).maybeSingle();
  if (error) throw error;
  return data ? toJob(data) : null;
}

export async function createJobCard(fields: {
  customer: string;
  vehicle: string;
  serviceType: string;
  channel: string;
  location: string;
  technicians: string[];
  priority: string;
  approvalCode: string;
  notes?: string;
  /**
   * Use this exact id rather than a fresh one.
   *
   * Lets a caller settle the id before the insert, so it can be written
   * somewhere durable first and the insert becomes retry-safe — a second
   * attempt collides on the primary key instead of producing a second job
   * card. See services/inspectionCompletionService.ts.
   */
  id?: string;
  /**
   * When the vehicle actually arrived, as an ISO instant. Defaults to now.
   * The intent intake lets staff record an arrival that happened earlier than
   * the moment they got round to filing it.
   */
  checkInDate?: string;

}): Promise<JobCardFull> {
  const id = fields.id ?? `JC-${Date.now()}`;
  const approved = !!fields.approvalCode;
  const { data, error } = await supabase
    .from('job_cards')
    .insert({
      id,
      shop_id: getShopId(),
      ro: null,
      invoice: null,
      customer: fields.customer,
      vehicle: fields.vehicle,
      service_type: fields.serviceType,
      channel: fields.channel,
      location: fields.location,
      technicians: fields.technicians,
      status: approved ? 'Approved' : 'Booked',
      priority: fields.priority,
      approval: approved ? 'Approved' : 'Pending',
      // A new job card has been looked at by nobody. It used to open holding
      // 1.6 labour hours and $96.50 of parts — chosen from the service type,
      // owed to no estimate, and written to the database as if somebody had
      // quoted them. Staff read them as a quote, and the revenue engines that
      // sum job_cards.parts_total read them as money.
      //
      // Hours and parts are measurements, not settings, so there is no shop
      // default to fall back to either. They start empty and stay empty until
      // somebody records what the job actually took.
      labor_hours: 0,
      parts_total: 0,
      workflow: approved ? ['Booked', 'Approved'] : ['Booked'],
      next_action: approved ? 'Convert to repair order' : 'Request approval',
      check_in_date: fields.checkInDate || new Date().toISOString(),
      notes: fields.notes ?? '',
    })
    .select()
    .single();
  if (error) throw error;
  // Non-blocking intelligence hook — fire-and-forget, never throws
  try {
    const { publishEvent } = await import('@/intelligence/IntelligenceService');
    publishEvent('JobCardCreated', getShopId(), '', 'job_card', id);
  } catch { /* intelligence must never affect production */ }
  // Non-blocking Sapelee Event Bus hook — fire-and-forget, never throws
  try {
    const { publishSapeleeEvent } = await import('@/lib/sapelee/publish');
    publishSapeleeEvent(supabase, {
      eventType: 'job_card.created',
      payload: { jobCardId: id },
      shopId: getShopId(),
      aggregateType: 'job_card',
      aggregateId: id,
    });
  } catch { /* sapelee integration must never affect production */ }

  // Recorded after the write, never before: an audit row for something that
  // did not happen is worse than a missing one, because it is believed.
  await recordAudit({
    action: AUDIT.jobCreated,
    entityType: 'job_card',
    entityId: id,
    after: {
      id, customer: data.customer, vehicle: data.vehicle,
      serviceType: data.service_type, status: data.status,
    },
  });
  return toJob(data);
}

export async function updateJobCard(id: string, fields: Partial<{
  status: string;
  approval: string;
  workflow: string[];
  nextAction: string;
  ro: string | null;
  invoice: string | null;
  technicians: string[];
  vehicle: string;
  serviceType: string;
  priority: string;
  location: string;
  laborHours: number;
  partsTotal: number;
  notes: string;
}>): Promise<void> {
  const update: Record<string, unknown> = {};
  if (fields.status !== undefined) update.status = fields.status;
  if (fields.approval !== undefined) update.approval = fields.approval;
  if (fields.workflow !== undefined) update.workflow = fields.workflow;
  if (fields.nextAction !== undefined) update.next_action = fields.nextAction;
  if (fields.ro !== undefined) update.ro = fields.ro;
  if (fields.invoice !== undefined) update.invoice = fields.invoice;
  if (fields.technicians !== undefined) update.technicians = fields.technicians;
  if (fields.vehicle !== undefined) update.vehicle = fields.vehicle;
  if (fields.serviceType !== undefined) update.service_type = fields.serviceType;
  if (fields.priority !== undefined) update.priority = fields.priority;
  if (fields.location !== undefined) update.location = fields.location;
  if (fields.laborHours !== undefined) update.labor_hours = fields.laborHours;
  if (fields.partsTotal !== undefined) update.parts_total = fields.partsTotal;
  // notes was readable but never writable: the column was mapped on read and
  // set on create, and omitted here. So a job's instructions could not be
  // changed after check-in, and the job.work_added alert had nothing to fire
  // on.
  if (fields.notes !== undefined) update.notes = fields.notes;
  const { error } = await supabase.from('job_cards').update(update).eq('id', id).in('shop_id', getShopIds());
  if (error) throw error;

  await recordAudit({
    action: AUDIT.jobUpdated,
    entityType: 'job_card',
    entityId: id,
    after: update,
  });
}

/**
 * Raise the Draft invoice for a job being closed.
 *
 * Lives here rather than in the view because closing is where the money is
 * decided, and a caller that forgets to invoice is exactly how eight jobs got
 * closed across three days with `invoice = null` on every one.
 *
 * Draft, never Sent or Paid: a person still reviews and issues it.
 */
async function draftInvoiceForJob(job: JobCardFull): Promise<string> {
  const [{ nextInvoiceNumber, createInvoice }, { fetchShopSettings, SHOP_PRICING_DEFAULTS }] = await Promise.all([
    import('./invoiceService'),
    import('./shopSettingsService'),
  ]);

  const settings = await fetchShopSettings().catch(() => null);
  const laborRate = settings?.laborRate ?? SHOP_PRICING_DEFAULTS.laborRate;

  const lines: import('@/lib/domain/invoiceMath').InvoiceLine[] = [];
  if (job.laborHours > 0) {
    lines.push({
      type: 'labor', note: '', description: `Labor — ${job.serviceType || 'service'}`,
      qty: job.laborHours, rate: laborRate,
    });
  }
  if (job.partsTotal > 0) {
    // Job cards carry a parts total, not itemised parts. Billing it as one
    // line is honest about that rather than inventing line items.
    lines.push({ type: 'parts', note: '', description: 'Parts', qty: 1, rate: job.partsTotal });
  }

  const invNumber = await nextInvoiceNumber();
  await createInvoice({
    invoiceNumber: invNumber,
    customerName:  job.customer,
    customerId:    '',
    vehicle:       job.vehicle,
    jobCardId:     job.id,
    status:        'Draft',
    lines,
    discount:      0,
    shopSupplies:  0,
    taxRate:       settings?.defaultTaxRate ?? 0,
    notes:         `From ${job.id}. ${job.serviceType || ''} ${job.notes || ''}`.trim(),
    dueDate:       '',
    paidDate:      null,
    currency:      settings?.defaultCurrency ?? 'USD',
  });
  return invNumber;
}

export interface CloseJobOptions {
  /**
   * Draft an invoice from the job card when it has none. Default true.
   *
   * False when the job's repair order is where it is billed (the RO's own QA
   * sign-off or "Convert to invoice" raises that invoice). Drafting here as
   * well would bill the same job twice. See services/jobCardRoLink.ts.
   */
  draftInvoice?: boolean;
}

export async function closeJob(
  job: JobCardFull,
  options: CloseJobOptions = {},
): Promise<{ invoiceNumber: string | null; invoiceError: string | null }> {
  const draftInvoice = options.draftInvoice ?? true;
  const closedDate = new Date().toISOString();

  // The archive row belongs to the job's own shop, not whichever location the
  // user is working in. A D1 Imports job closed from Location 2 after the two
  // were merged stays a D1 Imports record. Falls back to the active shop when
  // the row cannot be found (an interrupted earlier close), as before.
  const { data: source, error: sourceError } = await supabase
    .from('job_cards').select('shop_id').eq('id', job.id).in('shop_id', getShopIds()).maybeSingle();
  if (sourceError) throw sourceError;
  const jobShopId = ((source as { shop_id?: string } | null)?.shop_id) || getShopId();

  const { error: insertError } = await supabase.from('closed_jobs').insert({
    id: job.id,
    shop_id: jobShopId,
    ro: job.ro,
    invoice: job.invoice,
    customer: job.customer,
    vehicle: job.vehicle,
    service_type: job.serviceType,
    channel: job.channel,
    location: job.location,
    technicians: job.technicians,
    status: 'Closed',
    priority: job.priority,
    approval: job.approval,
    labor_hours: job.laborHours,
    parts_total: job.partsTotal,
    workflow: [...job.workflow, 'Closed'],
    check_in_date: job.checkInDate,
    closed_date: closedDate,
    created_at: job.checkInDate,
  });
  if (insertError) throw insertError;
  const { error: deleteError } = await supabase.from('job_cards').delete().eq('id', job.id).in('shop_id', getShopIds());
  if (deleteError) throw deleteError;

  // Invoice after the job is safely archived, never before. A failure here
  // leaves a closed job that still needs billing — recoverable, and reported.
  // Drafting first would risk an invoice for a job that never closed.
  let invoiceNumber: string | null = job.invoice || null;
  let invoiceError: string | null = null;
  if (!invoiceNumber && draftInvoice) {
    try {
      invoiceNumber = await draftInvoiceForJob(job);
      // Link it back, so the archive row says what was billed for this job.
      const { error: linkError } = await supabase
        .from('closed_jobs')
        .update({ invoice: invoiceNumber })
        .eq('id', job.id)
        .in('shop_id', getShopIds());
      if (linkError) invoiceError = `Invoice ${invoiceNumber} was created but could not be linked: ${linkError.message}`;
    } catch (e) {
      invoiceNumber = null;
      invoiceError = e instanceof Error ? e.message : 'unknown error';
    }
  }

  // Non-blocking intelligence hook — fire-and-forget, never throws
  try {
    const { publishEvent } = await import('@/intelligence/IntelligenceService');
    publishEvent('RepairOrderCompleted', getShopId(), '', 'job_card', job.id);
  } catch { /* intelligence must never affect production */ }
  // Non-blocking Sapelee Event Bus hook — fire-and-forget, never throws
  try {
    const { publishSapeleeEvent } = await import('@/lib/sapelee/publish');
    publishSapeleeEvent(supabase, {
      eventType: 'repair.completed',
      payload: { jobCardId: job.id, completedAt: closedDate },
      shopId: getShopId(),
      aggregateType: 'job_card',
      aggregateId: job.id,
    });
  } catch { /* sapelee integration must never affect production */ }

  return { invoiceNumber, invoiceError };
}

export async function deleteJobCard(id: string): Promise<void> {
  // Read first: after the delete there is nothing left to describe, and a
  // deletion nobody can reconstruct is exactly the gap an audit trail exists
  // to close.
  const { data: before } = await supabase
    .from('job_cards').select('*').eq('id', id).in('shop_id', getShopIds()).maybeSingle();

  const { error } = await supabase.from('job_cards').delete().eq('id', id).in('shop_id', getShopIds());
  if (error) throw error;

  await recordAudit({
    action: AUDIT.jobDeleted,
    entityType: 'job_card',
    entityId: id,
    before: before ? {
      id, customer: before.customer, vehicle: before.vehicle,
      serviceType: before.service_type, status: before.status,
      ro: before.ro, invoice: before.invoice,
    } : null,
  });
}
