import { supabase } from '@/lib/supabase';
import { getShopId, getShopIds } from '@/lib/shopStore';
import { flagRequestHeaders } from '@/lib/featureFlags/requestHeaders';
import { D1_MERGED_SHOP_ID } from '@/lib/whatsapp/config';
import type { PartsEstimate } from './partsEstimateService';

/**
 * RedlineD1 → Laos Auto Parts catalog inquiry sync.
 *
 * The flow (Odey's design, 2026-12-01):
 *
 * 1. A vehicle is added in RedlineD1 → a draft parts quotation is created
 *    automatically for that vehicle and its customer
 *    (autoCreateQuotationForVehicle, hooked from vehicleService.saveVehicle).
 * 2. The moment a quotation holds BOTH a vehicle and at least one part
 *    line, a matching part-request inquiry is created in the Laos Auto
 *    Parts catalog system (laosautopartscatalog.com), where it lands in
 *    the shop's inquiry Sheet + admin as "New", ready to broadcast to
 *    local sellers. The hooks live in partsEstimateService (create, and
 *    update transitions judged by shouldFireLaosSync); a quotation
 *    created manually with vehicle + parts fires the same way.
 *
 * One inquiry per quotation (Odey's call, 2026-12-01): the part field
 * carries the quotation's part-name summary and every line is listed in
 * the notes with its part number, quantity and condition. An inquiry
 * never fires without parts — a vehicle-only inquiry gives the sellers
 * nothing to quote.
 *
 * ## Gates — both must pass, in this order
 *
 * 1. Shop allowlist: D1 Imports' merged shop only (the same shop id the
 *    WhatsApp pilot allowlists in lib/whatsapp/config). This integration
 *    belongs to D1 Imports' own parts business; no other tenant's
 *    quotations may ever land in D1's catalog, whatever flags say.
 * 2. The `laos_inquiry_sync` feature flag, evaluated for the active shop
 *    through /api/feature-flags (the client flag path). Fail-closed: a
 *    missing row, a failed fetch or any error means NO sync. The flag is
 *    the owner's off-switch — it stops the sync without a deploy.
 *
 * ## Failure behaviour
 *
 * Fire-and-forget by design. The sync never throws and never blocks or
 * fails the quotation save: a Laos-side outage (or the tab closing early)
 * loses the inquiry, never the quotation. One attempt, no retry — the
 * intake endpoint has no idempotency key, and a duplicate inquiry in the
 * catalog admin is worse than a missing one (a missing one is visible:
 * the quotation exists here and no INQ appeared there).
 */

export const LAOS_INQUIRY_FLAG_KEY = 'laos_inquiry_sync';

/** The catalog's inquiry intake endpoint (Apps Script "Request Form Intake"). */
export const LAOS_INQUIRY_ENDPOINT =
  'https://script.google.com/macros/s/AKfycbzViDis55WtxZBuP4b0Xpz13G7QHC4hF_1k_bTLzvtzayWQ51u6XOmvAzlP7Q_YV28l1g/exec';

/** Shops whose parts quotations sync to the Laos catalog. D1 Imports only. */
export const LAOS_SYNC_SHOP_IDS: readonly string[] = [D1_MERGED_SHOP_ID];

export function isLaosSyncShop(shopId: string | null | undefined): boolean {
  return !!shopId && LAOS_SYNC_SHOP_IDS.includes(shopId);
}

/** The shape the Laos intake endpoint accepts (same payload the catalog's own request form posts). */
export interface LaosInquiryPayload {
  name: string;
  phone: string;
  city: string;
  part: string;
  oem: string;
  vehicle: string;
  year: string;
  vin: string;
  qty: number;
  condition: string;
  notes: string;
  lang: string;
}

/** Contact/vehicle details resolved from the shop's own records, when they match. */
export interface LaosInquiryEnrichment {
  phone?: string;
  vin?: string;
  year?: string;
  /** "Make Model" from the matched vehicle record, replacing the picker label. */
  vehicleDisplay?: string;
}

/**
 * Build the inquiry payload for a quotation — pure, so it is unit-testable.
 * Returns null when the quotation names no vehicle: no vehicle, no inquiry
 * (Odey's rule is "a vehicle added to a parts quotation").
 */
export function buildLaosInquiryPayload(
  est: PartsEstimate,
  enr: LaosInquiryEnrichment = {},
): LaosInquiryPayload | null {
  const vehicleLabel = (est.vehicle || '').trim();
  if (!vehicleLabel) return null;

  const items = est.lineItems && est.lineItems.length > 0
    ? est.lineItems
    : [{
        partName: est.partName, partNumber: est.partNumber,
        condition: est.condition, quantity: est.quantity, unitCost: est.unitCost,
      }];

  const partSummary = est.partName
    || items.map(i => i.partName).filter(Boolean).join(', ');

  const noteLines: string[] = [];
  const refs: string[] = ['From RedlineD1 Parts Quotation'];
  if (est.jobCardNumber) refs.push('Job Card ' + est.jobCardNumber);
  if (est.repairOrderNumber) refs.push('RO ' + est.repairOrderNumber);
  noteLines.push(refs.join(' · '));
  noteLines.push('Parts:');
  items.forEach(i => {
    const bits = [i.partName || '—'];
    if (i.partNumber) bits.push('PN ' + i.partNumber);
    bits.push('Qty ' + (i.quantity || 1));
    if (i.condition) bits.push(i.condition);
    noteLines.push('• ' + bits.join(' · '));
  });
  if (est.notes && est.notes.trim()) {
    noteLines.push('');
    noteLines.push('Quotation notes: ' + est.notes.trim());
  }

  return {
    name: est.customerName || '',
    phone: enr.phone || '',
    city: '',
    part: partSummary,
    // A single line's part number is the OEM reference; with several lines
    // every number is already listed per line in the notes.
    oem: items.length === 1 ? (items[0].partNumber || '') : '',
    vehicle: enr.vehicleDisplay || vehicleLabel,
    year: enr.year || '',
    vin: enr.vin || '',
    qty: est.quantity || items.reduce((s, i) => s + (i.quantity || 1), 0),
    condition: est.condition || '',
    notes: noteLines.join('\n'),
    lang: 'en',
  };
}

/**
 * Best-effort enrichment from the shop's own records. The quotation stores
 * the customer name and the vehicle picker label as text; the records
 * behind them hold the phone, VIN and year. Exact matches only, scoped to
 * the shops this user can see — a miss simply leaves the field blank, the
 * same as a walk-in inquiry with details the customer didn't give.
 */
async function enrich(est: PartsEstimate): Promise<LaosInquiryEnrichment> {
  const out: LaosInquiryEnrichment = {};
  const shopIds = getShopIds();
  try {
    if (est.customerName) {
      const { data } = await supabase
        .from('customers')
        .select('phone')
        .eq('name', est.customerName)
        .in('shop_id', shopIds)
        .limit(1);
      const phone = (data ?? [])[0]?.phone as string | undefined;
      if (phone) out.phone = phone;
    }
    if (est.vehicle) {
      const { data } = await supabase
        .from('vehicles')
        .select('vin, year, make, model')
        .eq('label', est.vehicle)
        .in('shop_id', shopIds)
        .limit(1);
      const v = (data ?? [])[0];
      if (v) {
        if (v.vin) out.vin = v.vin as string;
        if (v.year) out.year = String(v.year);
        const display = [v.make, v.model].filter(Boolean).join(' ').trim();
        if (display) out.vehicleDisplay = display;
      }
    }
  } catch { /* enrichment is optional — blank fields beat a failed sync */ }
  return out;
}

/** The flag gate, via the same /api/feature-flags feed the app shell reads. */
async function laosSyncFlagOn(): Promise<boolean> {
  try {
    const res = await fetch('/api/feature-flags', {
      credentials: 'include',
      headers: flagRequestHeaders(),
    });
    if (!res.ok) return false;
    const data = await res.json() as { flags?: Record<string, boolean> };
    return data?.flags?.[LAOS_INQUIRY_FLAG_KEY] === true;
  } catch {
    return false; // Fail-closed, like the rest of the flag system.
  }
}

/**
 * Create the Laos catalog inquiry for a parts quotation. Never throws;
 * safe to call fire-and-forget (`void syncPartsEstimateToLaos(est)`).
 */
/** A quotation can raise an inquiry once it names a vehicle AND ≥1 part. */
export function isLaosSyncReady(est: PartsEstimate): boolean {
  return Boolean(est.vehicle && est.vehicle.trim()) && (est.lineItems?.length ?? 0) > 0;
}

/**
 * Whether an update should fire the sync: the quotation BECOMES ready
 * (vehicle + parts) in this update and was not ready before. That single
 * transition rule covers both completions — a vehicle added to a
 * quotation that already lists parts, and the first part added to the
 * auto-created quotation a new vehicle received — and it is what keeps
 * the sync to one inquiry per quotation: edits to an already-ready
 * quotation never re-fire. (Removing every part and re-adding one is a
 * fresh transition and fires again — rare, and the new inquiry is the
 * accurate one.)
 */
export function shouldFireLaosSync(
  before: { vehicle: string; lineCount: number } | null,
  after: PartsEstimate,
): boolean {
  if (!isLaosSyncReady(after)) return false;
  const wasReady = Boolean(
    before && before.vehicle && before.vehicle.trim() && before.lineCount > 0,
  );
  return !wasReady;
}

export async function syncPartsEstimateToLaos(est: PartsEstimate): Promise<void> {
  try {
    if (!isLaosSyncReady(est)) return;
    if (!isLaosSyncShop(getShopId())) return;
    if (!(await laosSyncFlagOn())) return;
    const payload = buildLaosInquiryPayload(est, await enrich(est));
    if (!payload) return;
    await fetch(LAOS_INQUIRY_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(payload),
    });
  } catch { /* fire-and-forget — see the header note on failure behaviour */ }
}

/** Notes stamp on quotations this flow creates — also the duplicate guard. */
export const AUTO_QUOTATION_NOTE =
  'Auto-created when this vehicle was added in RedlineD1. Add the parts here — the Laos Auto Parts inquiry fires automatically once parts are saved.';

/**
 * Step 1 of the flow: a vehicle was just added (vehicleService.saveVehicle
 * calls this fire-and-forget), so open its draft parts quotation — vehicle
 * and customer already on it, waiting for parts. No inquiry fires yet:
 * the sync needs parts (isLaosSyncReady), and the quotation's first
 * parts save fires it through the update hook in partsEstimateService.
 *
 * Same gates as the sync itself (D1 shop allowlist + flag), so other
 * tenants never grow Laos quotations. One auto-quotation per vehicle:
 * if one is already open for this vehicle label, this no-ops. Never
 * throws — a failure here must not affect the vehicle save.
 */
export async function autoCreateQuotationForVehicle(vehicle: {
  label: string;
  customerId: string;
}): Promise<void> {
  try {
    const label = (vehicle.label ?? '').trim();
    if (!label) return;
    if (!isLaosSyncShop(getShopId())) return;
    if (!(await laosSyncFlagOn())) return;

    const shopIds = getShopIds();

    // Duplicate guard: an auto-created quotation already open for this
    // vehicle (matched by label + the stamp in its notes).
    const { data: existing } = await supabase
      .from('parts_estimates')
      .select('id, notes')
      .eq('vehicle', label)
      .in('shop_id', shopIds)
      .limit(50);
    if ((existing ?? []).some(r => String(r.notes ?? '').includes(AUTO_QUOTATION_NOTE))) return;

    // The quotation stores the customer as a name; resolve it from the
    // vehicle owner's record (the sync enriches the phone from it later).
    let customerName = '';
    if (vehicle.customerId) {
      const { data: cust } = await supabase
        .from('customers')
        .select('name')
        .eq('id', vehicle.customerId)
        .in('shop_id', shopIds)
        .limit(1);
      customerName = String((cust ?? [])[0]?.name ?? '');
    }

    // Dynamic import: partsEstimateService imports this module (its sync
    // hooks), so a static import back would be a cycle.
    const { createPartsEstimate } = await import('./partsEstimateService');
    await createPartsEstimate({
      partName: '', partNumber: '', quantity: 1, condition: 'New',
      lineItems: [],
      vendorName: '', vendorPhone: '', vendorEmail: '',
      unitCost: 0, totalCost: 0, coreCharge: 0,
      deposit: 0, depositCurrency: 'USD',
      status: 'Draft', quoteDate: '', validUntil: '',
      jobCardNumber: '', repairOrderNumber: '',
      vehicle: label,
      customerName,
      notes: AUTO_QUOTATION_NOTE,
      currency: 'USD',
    });
  } catch { /* fire-and-forget — see the header note on failure behaviour */ }
}
