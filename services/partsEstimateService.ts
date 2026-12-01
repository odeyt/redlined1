import { supabase } from '@/lib/supabase';
import { shouldFireLaosSync, syncPartsEstimateToLaos } from './laosInquirySync';
import { recordAudit } from '@/lib/domain/auditFromBrowser';
import { AUDIT } from '@/lib/domain/audit';
import { getShopId, getShopIds } from '@/lib/shopStore';
import { deriveRecordCurrency } from '@/lib/recordCurrency';
// One definition of what a quantity may be, shared with parts orders so a
// quote and the order it converts into cannot disagree.
import { summaryQuantity } from './partsOrderService';

export interface PartsEstimate {
  id: string;
  partName: string;
  partNumber: string;
  quantity: number;
  condition: string;
  lineItems: EstimateLineItem[];
  vendorName: string;
  vendorPhone: string;
  vendorEmail: string;
  unitCost: number;
  totalCost: number;
  coreCharge: number;
  /** Amount paid up front on the quote; carried into the order on convert. */
  deposit: number;
  /** Currency the deposit was handed over in. */
  depositCurrency: string;
  status: string;
  quoteDate: string;
  validUntil: string;
  jobCardNumber: string;
  repairOrderNumber: string;
  vehicle: string;
  customerName: string;
  notes: string;
  currency: string;
  createdAt: string;
}

export interface EstimateLineItem {
  partName: string;
  partNumber: string;
  condition: string;
  quantity: number;
  unitCost: number;
  vendorName?: string;
  currency?: string;
  /**
   * What the quantity counts. Rides inside the `line_items` JSONB, so an
   * older quote simply has no `unit` and reads as the default — no migration
   * and nothing to backfill. Kept identical to partsOrderService.LineItem so
   * a quote converts to an order without losing it.
   */
  unit?: string;
  /**
   * Where this line has got to with the vendor: not_ordered | ordered |
   * received. Read through `lineState` in lib/parts/lineProcurement.ts, which
   * defaults an absent or unrecognised value rather than trusting it.
   *
   * Same JSONB reasoning as `unit`, and likewise kept identical to
   * partsOrderService.LineItem so converting a quote to an order carries the
   * ordering already recorded against each part instead of resetting it.
   */
  orderState?: string;
  /**
   * Deposit already paid to the vendor for THIS line, in THIS line's currency.
   *
   * Per line because that is the question it answers: one deposit figure for a
   * sheet of eight parts cannot say which parts were paid for. Totalled per
   * currency and never summed across currencies — see `depositByCurrency`.
   */
  deposit?: number;
  /**
   * The currency the deposit was actually PAID in, when it differs from the
   * one the line is quoted in.
   *
   * Absent means "same as the line", so every quotation written before this
   * existed still reads correctly and a single-currency shop never sees it.
   *
   * Added because the two were assumed identical and here they routinely are
   * not: a headlight quoted at THB 900 with 380,000 kip put down was recorded
   * as THB 380,000 — four hundred times the quote — and the balance due showed
   * zero. Resolved through `lineDepositCurrency`, never read raw.
   *
   * Same JSONB reasoning as `unit`, and kept identical to
   * partsOrderService.LineItem so converting a quote to an order carries the
   * payment currency instead of silently re-reading it as the line's.
   */
  depositCurrency?: string;
  /**
   * When this line was ordered, and when it arrived. ISO timestamps, written
   * by `applyProcurementState` on the TRANSITION only — re-selecting the state
   * a line is already in leaves them alone, and moving a line backwards clears
   * what is no longer true. Both rules are the ones the vehicles completion
   * trigger arrived at, for the same reasons.
   */
  orderedAt?: string | null;
  receivedAt?: string | null;
}

export const ESTIMATE_STATUSES = ['Draft', 'Quoted', 'Pending Customer', 'Approved', 'Declined', 'Expired', 'Converted'];
export const PART_CONDITIONS = ['New', 'Genuine', 'OEM', 'Aftermarket', 'Remanufactured', 'Used', 'Refurbished'];

function mapEstimate(r: Record<string, unknown>): PartsEstimate {
  const unitCost = Number(r.unit_cost ?? 0);
  const quantity = Number(r.quantity ?? 1);
  const core     = Number(r.core_charge ?? 0);
  const total    = Number(r.total_cost ?? unitCost * quantity);

  let lineItems: EstimateLineItem[] = [];
  try {
    const raw = r.line_items as EstimateLineItem[] | string | null;
    const parsed: EstimateLineItem[] = typeof raw === 'string' ? JSON.parse(raw) : (raw ?? []);
    if (Array.isArray(parsed) && parsed.length > 0) {
      lineItems = parsed.map(item => ({
        ...item,
        quantity: Number(item.quantity) || 1,
        unitCost: Number(item.unitCost) || 0,
      }));
    }
  } catch { /* ignore */ }

  if (lineItems.length === 0) {
    lineItems = [{
      partName:   (r.part_name as string)   || '',
      partNumber: (r.part_number as string) || '',
      condition:  (r.condition as string)   || 'New',
      quantity,
      unitCost,
    }];
  }

  return {
    id:                 r.id as string,
    partName:           (r.part_name as string)        || '',
    partNumber:         (r.part_number as string)      || '',
    quantity,
    condition:          (r.condition as string)        || 'New',
    lineItems,
    vendorName:         (r.vendor_name as string)      || '',
    vendorPhone:        (r.vendor_phone as string)     || '',
    vendorEmail:        (r.vendor_email as string)     || '',
    unitCost,
    totalCost:          total,
    coreCharge:         core,
    deposit:            Number(r.deposit ?? 0),
    depositCurrency:    (r.deposit_currency as string) || (r.currency as string) || 'USD',
    status:             (r.status as string)           || 'Draft',
    quoteDate:          (r.quote_date as string)       || '',
    validUntil:         (r.valid_until as string)      || '',
    jobCardNumber:      (r.job_card_number as string)  || '',
    repairOrderNumber:  (r.repair_order_number as string) || '',
    vehicle:            (r.vehicle as string)          || '',
    customerName:       (r.customer_name as string)    || '',
    notes:              (r.notes as string)            || '',
    currency:           (r.currency as string)         || 'USD',
    createdAt:          (r.created_at as string)       || '',
  };
}

function buildPayload(o: Omit<PartsEstimate, 'id' | 'createdAt'>) {
  const items = o.lineItems && o.lineItems.length > 0 ? o.lineItems : [{
    partName: o.partName, partNumber: o.partNumber,
    condition: o.condition, quantity: o.quantity, unitCost: o.unitCost,
  }];
  const total = items.reduce((s, i) => s + i.unitCost * i.quantity, 0);
  const firstItem = items[0];
  const partNameSummary = items.length === 1
    ? firstItem.partName
    : items.map(i => i.partName).filter(Boolean).join(', ');
  return {
    line_items:           items,
    part_name:            partNameSummary,
    part_number:          firstItem.partNumber,
    quantity:             summaryQuantity(items),
    condition:            firstItem.condition,
    unit_cost:            items.length === 1 ? firstItem.unitCost : 0,
    total_cost:           total,
    core_charge:          o.coreCharge,
    deposit:              o.deposit ?? 0,
    deposit_currency:     o.depositCurrency || o.currency,
    vendor_name:          o.vendorName,
    vendor_phone:         o.vendorPhone,
    vendor_email:         o.vendorEmail,
    status:               o.status,
    quote_date:           o.quoteDate || null,
    valid_until:          o.validUntil || null,
    job_card_number:      o.jobCardNumber,
    repair_order_number:  o.repairOrderNumber,
    vehicle:              o.vehicle,
    customer_name:        o.customerName,
    notes:                o.notes,
    // Follows the lines when they all name one currency — the record used to
    // keep whatever the form defaulted to, so a LAK quote could be stored as
    // THB. See lib/recordCurrency.
    currency:             deriveRecordCurrency(items, o.currency),
  };
}

export async function fetchPartsEstimates(): Promise<PartsEstimate[]> {
  const { data, error } = await supabase
    .from('parts_estimates')
    .select('*')
    .in('shop_id', getShopIds())
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []).map(mapEstimate);
}

/**
 * The parts quotation already opened for a job card, if there is one.
 *
 * Counterpart to findRepairOrderByJobCard — the same question, asked before
 * a retried hand-off opens a second quote against one job.
 */
export async function findPartsEstimateByJobCard(jobCardNumber: string): Promise<PartsEstimate | null> {
  if (!jobCardNumber) return null;
  const { data, error } = await supabase
    .from('parts_estimates')
    .select('*')
    .eq('job_card_number', jobCardNumber)
    .in('shop_id', getShopIds())
    .order('created_at', { ascending: true })
    .limit(1);
  if (error) throw error;
  const row = (data ?? [])[0];
  return row ? mapEstimate(row) : null;
}

/** One quotation by its id, within the shops this user can see. */
export async function fetchPartsEstimateById(id: string): Promise<PartsEstimate | null> {
  if (!id) return null;
  const { data, error } = await supabase
    .from('parts_estimates')
    .select('*')
    .eq('id', id)
    .in('shop_id', getShopIds())
    .maybeSingle();
  if (error) throw error;
  return data ? mapEstimate(data) : null;
}

/**
 * `opts.id` settles the row's id before the insert, as createJobCard's `id`
 * does: a retried or double-submitted request then collides on the primary
 * key instead of opening a second quotation. Every existing caller omits it
 * and gets a database-generated id, as before.
 */
export async function createPartsEstimate(
  o: Omit<PartsEstimate, 'id' | 'createdAt'>,
  opts: { id?: string } = {},
): Promise<PartsEstimate> {
  const { data, error } = await supabase
    .from('parts_estimates')
    .insert({ ...(opts.id ? { id: opts.id } : {}), shop_id: getShopId(), ...buildPayload(o) })
    .select().single();
  if (error) throw error;

  await recordAudit({
    action: AUDIT.partsEstimateCreated,
    entityType: 'parts_estimate',
    entityId: data.id as string,
    after: {
      vendor: data.vendor_name, status: data.status, totalCost: data.total_cost,
      deposit: data.deposit, currency: data.currency,
      jobCardNumber: data.job_card_number, customer: data.customer_name,
    },
  });
  const created = mapEstimate(data);
  // Laos Auto Parts catalog sync (D1 Imports only, flag-gated — see
  // services/laosInquirySync). Fire-and-forget: it can never fail or delay
  // the save, and it no-ops for shops/quotations it does not apply to.
  void syncPartsEstimateToLaos(created);
  return created;
}

export async function updatePartsEstimate(id: string, o: Partial<Omit<PartsEstimate, 'id' | 'createdAt'>>): Promise<PartsEstimate> {
  // Laos catalog sync fires when this update makes the quotation READY
  // (vehicle + at least one part) and it was not ready before — see
  // shouldFireLaosSync in laosInquirySync. That covers a vehicle added to
  // a quotation that already lists parts, and the first parts saved onto
  // the auto-created quotation a new vehicle received. Read the current
  // state first, only when this update touches the vehicle or the lines;
  // edits to an already-ready quotation deliberately do not re-sync —
  // the inquiry already raised stays the record.
  let beforeState: { vehicle: string; lineCount: number } | null = null;
  if (o.vehicle !== undefined || o.lineItems !== undefined) {
    const { data: before } = await supabase
      .from('parts_estimates').select('vehicle, line_items')
      .eq('id', id).in('shop_id', getShopIds()).maybeSingle();
    if (before) {
      beforeState = {
        vehicle: ((before.vehicle as string | null) ?? ''),
        lineCount: Array.isArray(before.line_items) ? before.line_items.length : 0,
      };
    }
  }
  // If all required fields are present, do a full update via buildPayload.
  // If only a subset (e.g. status + notes), build a partial column map to avoid
  // writing undefined values that violate NOT NULL constraints.
  const isFullUpdate = o.lineItems !== undefined || o.quantity !== undefined;
  const payload = isFullUpdate
    ? buildPayload(o as Omit<PartsEstimate, 'id' | 'createdAt'>)
    : buildPartialPayload(o);

  const { data, error } = await supabase
    .from('parts_estimates')
    .update(payload)
    .eq('id', id).in('shop_id', getShopIds())
    .select().single();
  if (error) throw error;

  await recordAudit({
    action: AUDIT.partsEstimateUpdated,
    entityType: 'parts_estimate',
    entityId: id,
    after: {
      vendor: data.vendor_name, status: data.status, totalCost: data.total_cost,
      deposit: data.deposit, currency: data.currency,
      jobCardNumber: data.job_card_number, customer: data.customer_name,
    },
  });
  const updated = mapEstimate(data);
  if (shouldFireLaosSync(beforeState, updated)) void syncPartsEstimateToLaos(updated);
  return updated;
}

function buildPartialPayload(o: Partial<Omit<PartsEstimate, 'id' | 'createdAt'>>): Record<string, unknown> {
  const p: Record<string, unknown> = {};
  if (o.status        !== undefined) p.status             = o.status;
  if (o.notes         !== undefined) p.notes              = o.notes;
  if (o.partName      !== undefined) p.part_name          = o.partName;
  if (o.partNumber    !== undefined) p.part_number        = o.partNumber;
  if (o.condition     !== undefined) p.condition          = o.condition;
  if (o.quantity      !== undefined) p.quantity           = o.quantity;
  if (o.unitCost      !== undefined) p.unit_cost          = o.unitCost;
  if (o.totalCost     !== undefined) p.total_cost         = o.totalCost;
  if (o.coreCharge    !== undefined) p.core_charge        = o.coreCharge;
  if (o.deposit       !== undefined) p.deposit            = o.deposit;
  if (o.depositCurrency !== undefined) p.deposit_currency   = o.depositCurrency;
  if (o.vendorName    !== undefined) p.vendor_name        = o.vendorName;
  if (o.vendorPhone   !== undefined) p.vendor_phone       = o.vendorPhone;
  if (o.vendorEmail   !== undefined) p.vendor_email       = o.vendorEmail;
  if (o.quoteDate     !== undefined) p.quote_date         = o.quoteDate || null;
  if (o.validUntil    !== undefined) p.valid_until        = o.validUntil || null;
  if (o.jobCardNumber !== undefined) p.job_card_number    = o.jobCardNumber;
  if (o.repairOrderNumber !== undefined) p.repair_order_number = o.repairOrderNumber;
  if (o.vehicle       !== undefined) p.vehicle            = o.vehicle;
  if (o.customerName  !== undefined) p.customer_name      = o.customerName;
  if (o.currency      !== undefined) p.currency           = o.currency;
  if (o.lineItems     !== undefined) p.line_items         = o.lineItems;
  return p;
}

export async function deletePartsEstimate(id: string): Promise<void> {
  const { data: before } = await supabase
    .from('parts_estimates').select('*').eq('id', id).in('shop_id', getShopIds()).maybeSingle();

  const { error } = await supabase
    .from('parts_estimates')
    .delete()
    .eq('id', id)
    .in('shop_id', getShopIds());
  if (error) throw error;

  await recordAudit({
    action: AUDIT.partsEstimateDeleted,
    entityType: 'parts_estimate',
    entityId: id,
    before: before ? {
      vendor: before.vendor_name, status: before.status, totalCost: before.total_cost,
      deposit: before.deposit, currency: before.currency,
      jobCardNumber: before.job_card_number, customer: before.customer_name,
    } : null,
  });
}
