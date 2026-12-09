'use client';

import { vehicleAutofill, fillBlanks } from '@/lib/vehicles/autofillFromVehicle';
import { useEffect, useState } from 'react';
import { useAlertFocus } from '@/lib/alerts/useAlertFocus';
import { usePagination } from '@/lib/usePagination';
import { Pagination } from '@/components/Pagination';
import { useAppDispatch, useAppState } from '@/lib/store';
import { Panel } from '@/components/Panel';
import { FilterPills } from '@/components/FilterPills';
import { TechPills } from '@/components/TechPill';
import { IntakeMonthTag, IntakeMonthLegend } from '@/components/IntakeMonthTag';
import { intakeMonthsIn, intakeStripe } from '@/lib/intakeMonth';
import {
  fetchRepairOrders, createRepairOrder, updateRepairOrder,
  deleteRepairOrder, nextRONumber, calcROTotal, calcPartsTotal,
  RO_STATUSES, type RepairOrder, type RoPart, type WorkLine,
} from '@/services/repairOrderService';
import { StorageImage } from '@/components/StorageImage';
import { createEstimate, nextEstimateNumber } from '@/services/estimateService';
import { createInvoice, formatMoney, CURRENCIES, nextInvoiceNumber } from '@/services/invoiceService';
import { fetchPartsOrders } from '@/services/partsOrderService';
import { fetchPartsEstimates } from '@/services/partsEstimateService';
import { fetchCustomerNames, fetchVehicles, saveVehicle } from '@/services/vehicleService';
import { saveCustomer } from '@/services/customerService';
import { fetchTechnicians, uniqueTechsByPerson, type Technician } from '@/services/technicianService';
import { fetchShopSettings, SHOP_PRICING_DEFAULTS, type ShopSettings } from '@/services/shopSettingsService';
import { useShop } from '@/lib/useShop';
import { useCapabilities } from '@/lib/auth/useCapabilities';
import { OwnerInsights } from '@/components/OwnerInsights';
import { seedLaborGuide } from '@/services/laborGuideService';
import { confirmOnline } from '@/lib/useOnline';
import { useFeatureFlag } from '@/components/featureFlags/FeatureFlagProvider';
import { takePendingRepairOrder } from '@/lib/intake/openRecord';
import { closeJobCardForRepairOrder, syncJobCardTechnicians, RO_CLOSES_JOB_CARD_FLAG } from '@/services/jobCardRoLink';
import { isActiveRepairOrderStatus } from '@/lib/intake/intentIntake';
import { PhotoGalleryModal } from '@/components/PhotoGalleryModal';
import { fetchEntityImages, uploadEntityImage, deleteEntityImage, saveEntityImageOrder } from '@/services/entityImageService';
import { RepairCaseWizard } from '@/components/RepairCaseWizard';
import type { RepairCase } from '@/services/repairCaseService';
import { completionDate, closedDateForStatusChange } from '@/lib/repairOrders/completionStamp';
import { getShopId } from '@/lib/shopStore';
import { LakTotalBox, lakRatesLabel, useLakRates } from '@/components/LakConversionBox';
import { combinedLakTotal, formatLak, lakRateCurrencies, needsLakTotal, type LakGroup } from '@/lib/lakConversion';

/** A repair order is single-currency: its whole total, for the D1 "Total in LAK". */
function roLakGroups(ro: RepairOrder): LakGroup[] {
  return [{ currency: ro.currency, total: calcROTotal(ro) }];
}

const fmt = (d: string) => d ? new Date(d).toLocaleDateString() : '—';

// ── Archive: Complete/Closed ROs older than this move out of the working list ──
const ARCHIVE_AFTER_DAYS = 60;
function isArchivedRO(ro: RepairOrder): boolean {
  if (ro.status !== 'Complete' && ro.status !== 'Closed') return false;
  const refDate = ro.closedDate || ro.openedDate;
  if (!refDate) return false;
  const ageDays = (Date.now() - new Date(refDate).getTime()) / 86400000;
  return ageDays >= ARCHIVE_AFTER_DAYS;
}

// ── Smart QA checklist generator ────────────────────────────────
interface QAItem { id: string; label: string; passed: boolean | null; }

function generateChecklist(concern: string, cause: string, correction: string): QAItem[] {
  const text = [concern, cause, correction].join(' ').toLowerCase();
  const items: { id: string; label: string }[] = [];

  // Always-present base items
  items.push(
    { id: 'clean', label: 'Vehicle returned clean — no grease or fingerprints on interior/exterior' },
    { id: 'personal', label: 'Customer personal items returned and undisturbed' },
    { id: 'paperwork', label: 'All paperwork and keys ready for customer' },
  );

  // Fluid / leak checks
  if (/oil|leak|drip|seal|gasket|pan|sump/.test(text))
    items.push(
      { id: 'oil_leak', label: 'No oil leaks visible — check under vehicle with white paper' },
      { id: 'oil_level', label: 'Engine oil level correct on dipstick' },
    );

  if (/coolant|radiator|overheat|water pump|thermostat|hose/.test(text))
    items.push(
      { id: 'coolant_level', label: 'Coolant level correct in reservoir and radiator' },
      { id: 'coolant_leak', label: 'No coolant leaks at hoses, radiator, or water pump' },
      { id: 'temp', label: 'Engine temperature gauge reads normal after warm-up' },
    );

  if (/transmission|gearbox|gear|shift/.test(text))
    items.push(
      { id: 'trans_fluid', label: 'Transmission fluid level correct' },
      { id: 'shift', label: 'All gears engage smoothly — no slipping or hesitation' },
    );

  if (/brake|caliper|rotor|pad|disc|stop/.test(text))
    items.push(
      { id: 'brake_feel', label: 'Brake pedal firm — no sponginess' },
      { id: 'brake_noise', label: 'No squealing or grinding noise during braking' },
      { id: 'brake_straight', label: 'Vehicle stops straight — no pull to either side' },
      { id: 'brake_fluid', label: 'Brake fluid level correct' },
    );

  if (/a\/c|ac |air.con|aircon|refrigerant|freon|compressor|blower|hvac/.test(text))
    items.push(
      { id: 'ac_cold', label: 'A/C blows cold — outlet temperature below 10°C / 50°F' },
      { id: 'ac_noise', label: 'No A/C compressor noise or rattling' },
      { id: 'ac_leak', label: 'No refrigerant leaks at connections' },
    );

  if (/engine light|check engine|ecu|obd|code|dtc|scanner/.test(text))
    items.push(
      { id: 'no_light', label: 'No warning lights on dashboard after engine warm-up' },
      { id: 'scan_clear', label: 'OBD scan shows no stored or pending fault codes' },
    );

  if (/engine|misfire|idle|knock|timing|spark|ignition/.test(text))
    items.push(
      { id: 'idle', label: 'Engine idles smoothly — no rough idle or misfires' },
      { id: 'start', label: 'Engine starts cleanly on first crank' },
      { id: 'rev', label: 'Engine revs freely — no hesitation or stumble' },
    );

  if (/suspension|shock|strut|spring|bushing|noise|rattle|clunk/.test(text))
    items.push(
      { id: 'susp_noise', label: 'No clunking or rattling over bumps' },
      { id: 'susp_straight', label: 'Vehicle tracks straight — no wandering' },
    );

  if (/steering|power steering|alignment|wheel|tie rod/.test(text))
    items.push(
      { id: 'steer_straight', label: 'Steering wheel centered — no pull on straight road' },
      { id: 'steer_smooth', label: 'Steering smooth — no stiffness or noise on full lock' },
    );

  if (/tyre|tire|wheel|rotation|balance/.test(text))
    items.push(
      { id: 'tyre_pres', label: 'All tyre pressures set to spec' },
      { id: 'torque', label: 'Wheel lug nuts torqued to spec' },
    );

  if (/battery|alternator|electrical|wiring|fuse|starter|charge/.test(text))
    items.push(
      { id: 'battery', label: 'Battery voltage above 12.4V (engine off)' },
      { id: 'charge', label: 'Alternator charging — voltage 13.5–14.5V at idle' },
    );

  if (/exhaust|muffler|cat|catalytic|emission|smoke/.test(text))
    items.push(
      { id: 'exhaust_leak', label: 'No exhaust leaks — no ticking or soot marks at joints' },
      { id: 'smoke', label: 'No blue, white, or black smoke from exhaust' },
    );

  if (/sensor|abs|traction|stability|esc|esp/.test(text))
    items.push(
      { id: 'abs_light', label: 'ABS / traction / stability warning lights off' },
    );

  // Road test (always present for any mechanical work)
  items.push({ id: 'road_test', label: 'Road test completed — concern resolved and no new issues found' });

  // Dedup by id
  const seen = new Set<string>();
  return items
    .filter(i => { if (seen.has(i.id)) return false; seen.add(i.id); return true; })
    .map(i => ({ ...i, passed: null }));
}

// ── Misc items that SA must confirm are not left in the vehicle ──
const MISC_ITEMS: { id: string; label: string }[] = [
  { id: 'misc_tools',   label: 'No shop tools or equipment left in vehicle (ratchets, sockets, pliers, etc.)' },
  { id: 'misc_bolts',   label: 'No loose bolts, nuts, or hardware left inside vehicle or engine bay' },
  { id: 'misc_caps',    label: 'All caps and covers reinstalled (oil cap, air filter cover, fuse box lid, etc.)' },
  { id: 'misc_install', label: 'All parts that were removed and are to be reinstalled have been reinstalled' },
  { id: 'misc_drain',   label: 'All drain plugs and fill plugs properly torqued and sealed' },
  { id: 'misc_rags',    label: 'No shop rags, funnels, or catch pans left in or under the vehicle' },
  { id: 'misc_mats',    label: "Customer's floor mats, seat covers, and personal items returned to original position" },
];

// ── QA Sign-Off Panel ────────────────────────────────────────────
function QAPanel({ ro, onApprove, onSendBack }: {
  ro: RepairOrder;
  onApprove: (checklist: QAItem[], miscItems: QAItem[], advisorName: string, notes: string) => void;
  onSendBack: (advisorName: string, notes: string) => void;
}) {
  const [items, setItems] = useState<QAItem[]>(() => generateChecklist(ro.concern, ro.cause, ro.correction));
  const [misc,  setMisc]  = useState<QAItem[]>(() => MISC_ITEMS.map(i => ({ ...i, passed: null })));
  const [advisorName, setAdvisorName] = useState('');
  const [qaNotes, setQaNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const allChecked = items.every(i => i.passed !== null) && misc.every(i => i.passed !== null);
  const allPassed  = items.every(i => i.passed === true) && misc.every(i => i.passed === true);
  const failCount  = [...items, ...misc].filter(i => i.passed === false).length;

  function toggle(id: string, passed: boolean, isMisc = false) {
    const setter = isMisc ? setMisc : setItems;
    setter(prev => prev.map(i => i.id === id ? { ...i, passed: i.passed === passed ? null : passed } : i));
  }

  async function handleApprove() {
    if (!advisorName.trim()) { alert('Please enter your name to sign off.'); return; }
    if (!allChecked) { alert('Please mark every checklist item Pass or Fail before signing off.'); return; }
    if (failCount > 0 && !confirm(`${failCount} item${failCount > 1 ? 's' : ''} marked FAIL. Approve anyway and mark RO Complete?`)) return;
    setSubmitting(true);
    await onApprove(items, misc, advisorName.trim(), qaNotes);
    setSubmitting(false);
  }

  async function handleSendBack() {
    if (!advisorName.trim()) { alert('Please enter your name before returning to technician.'); return; }
    if (!confirm(`Return ${ro.roNumber} to technician for rework?`)) return;
    setSubmitting(true);
    await onSendBack(advisorName.trim(), qaNotes);
    setSubmitting(false);
  }

  const inp: React.CSSProperties = { width: '100%', padding: '8px 10px', borderRadius: 7, border: '1px solid var(--line)', background: 'var(--surface-soft)', color: 'var(--text)', fontSize: 13, boxSizing: 'border-box' };

  function CheckRow({ item, isMisc = false }: { item: QAItem; isMisc?: boolean }) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderRadius: 8, background: item.passed === true ? 'rgba(76,175,80,0.07)' : item.passed === false ? 'rgba(244,67,54,0.07)' : 'var(--surface-soft)', border: `1px solid ${item.passed === true ? 'rgba(76,175,80,0.25)' : item.passed === false ? 'rgba(244,67,54,0.25)' : 'var(--line)'}`, transition: 'all .15s' }}>
        <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
          <button type="button" onClick={() => toggle(item.id, true, isMisc)} style={{ padding: '3px 10px', borderRadius: 6, border: 'none', fontWeight: 700, fontSize: 11, cursor: 'pointer', background: item.passed === true ? '#4caf50' : '#e0e0e0', color: item.passed === true ? '#fff' : '#555', transition: 'all .1s' }}>✓ PASS</button>
          <button type="button" onClick={() => toggle(item.id, false, isMisc)} style={{ padding: '3px 10px', borderRadius: 6, border: 'none', fontWeight: 700, fontSize: 11, cursor: 'pointer', background: item.passed === false ? '#f44336' : '#e0e0e0', color: item.passed === false ? '#fff' : '#555', transition: 'all .1s' }}>✗ FAIL</button>
        </div>
        <span style={{ fontSize: 13, flex: 1, color: item.passed === false ? '#f44336' : 'var(--text)', fontWeight: item.passed === false ? 600 : 400 }}>{item.label}</span>
      </div>
    );
  }

  return (
    <div style={{ border: '2px solid #f59e0b', borderRadius: 14, background: 'rgba(245,158,11,0.04)', overflow: 'hidden', marginTop: 16 }}>
      <div style={{ background: '#f59e0b', color: '#fff', padding: '10px 20px', display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ fontSize: 18 }}>🔍</span>
        <div>
          <div style={{ fontWeight: 800, fontSize: 14 }}>SA QA Inspection — Awaiting Sign-Off</div>
          <div style={{ fontSize: 12, opacity: 0.9 }}>Technician submitted work. Complete all checks before marking the RO Complete.</div>
        </div>
      </div>

      <div style={{ padding: '16px 20px' }}>
        {/* 3C summary */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 16 }}>
          {[
            { color: '#f44336', label: '🔴 Concern', text: ro.concern },
            { color: '#ff9800', label: '🟡 Cause', text: ro.cause },
            { color: '#4caf50', label: '🟢 Correction', text: ro.correction },
          ].map(({ label, text, color }) => (
            <div key={label} style={{ fontSize: 13, padding: '7px 12px', borderRadius: 7, background: 'var(--surface-soft)', border: '1px solid var(--line)' }}>
              <span style={{ fontWeight: 700, color }}>{label}: </span>
              {text || <em style={{ color: 'var(--muted)' }}>Not recorded</em>}
            </div>
          ))}
        </div>

        {/* Repair-specific checklist */}
        <div className="section-label" style={{ marginBottom: 8 }}>
          Step 1 — Repair Verification ({items.length} items)
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 18 }}>
          {items.map(item => <CheckRow key={item.id} item={item} />)}
        </div>

        {/* Misc items */}
        <div className="section-label" style={{ marginBottom: 8 }}>
          Step 2 — Vehicle Walk-Around & Misc Items ({misc.length} items)
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 18 }}>
          {misc.map(item => <CheckRow key={item.id} item={item} isMisc />)}
        </div>

        {/* Notes + Signature */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 14 }}>
          <div>
            <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: 4 }}>QA Notes (optional)</label>
            <textarea value={qaNotes} onChange={e => setQaNotes(e.target.value)} placeholder="Observations, follow-up items, or customer instructions…" style={{ ...inp, minHeight: 70, resize: 'vertical' }} />
          </div>
          <div>
            <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: 4 }}>Service Advisor Signature *</label>
            <input value={advisorName} onChange={e => setAdvisorName(e.target.value)} placeholder="Type your full name to sign off…" style={inp} />
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>By signing, you confirm the vehicle passed inspection and is ready for the customer.</div>
          </div>
        </div>

        {!allChecked && (
          <div style={{ background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.4)', borderRadius: 8, padding: '8px 14px', fontSize: 12, color: '#b45309', marginBottom: 12 }}>
            ⚠ Mark every item Pass or Fail to enable sign-off. ({[...items, ...misc].filter(i => i.passed === null).length} remaining)
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, borderTop: '1px solid var(--line)', paddingTop: 14 }}>
          <button type="button" onClick={handleSendBack} disabled={submitting} style={{ flex: 1, padding: '10px', borderRadius: 8, border: '1px solid rgba(244,67,54,0.4)', background: 'rgba(244,67,54,0.07)', color: '#f44336', fontWeight: 700, fontSize: 13, cursor: submitting ? 'not-allowed' : 'pointer' }}>
            ↩ Send Back to Technician
          </button>
          <button type="button" onClick={handleApprove} disabled={submitting || !allChecked || !advisorName.trim()}
            onMouseEnter={e => { if (allChecked && advisorName.trim() && !submitting) { const c = allPassed ? '#4caf50' : '#f59e0b'; e.currentTarget.style.background = c; e.currentTarget.style.color = '#fff'; } }}
            onMouseLeave={e => { if (allChecked && advisorName.trim() && !submitting) { const c = allPassed ? '#4caf50' : '#f59e0b'; e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = c; } }}
            style={{ flex: 2, padding: '10px', borderRadius: 999, border: allChecked && advisorName.trim() ? `2px solid ${allPassed ? '#4caf50' : '#f59e0b'}` : '2px solid #aaa', background: 'transparent', color: allChecked && advisorName.trim() ? (allPassed ? '#4caf50' : '#f59e0b') : '#aaa', fontWeight: 800, fontSize: 13, cursor: (submitting || !allChecked || !advisorName.trim()) ? 'not-allowed' : 'pointer', opacity: submitting ? 0.7 : 1, transition: 'background .15s, color .15s' }}>
            {submitting ? 'Processing…' : allChecked && advisorName.trim() ? (allPassed ? '✓ Approve — Mark Complete' : '⚠ Approve with Fails — Mark Complete') : 'Complete all checks + sign to approve'}
          </button>
        </div>
      </div>
    </div>
  );
}

const STATUS_COLORS: Record<string, string> = {
  'Open': '#2196f3',
  'In Progress': '#ff9800',
  'Pending Parts': '#9c27b0',
  'Pending Approval': '#f59e0b',
  'Complete': '#4caf50',
  'Closed': '#888',
  'Void': '#f44336',
};

const STATUS_ICONS: Record<string, string> = {
  'Open':             '📋',
  'In Progress':      '🔧',
  'Pending Parts':    '📦',
  'Pending Approval': '⏳',
  'Complete':         '✅',
  'Closed':           '🔒',
  'Void':             '🚫',
};

function statusLabel(s: string) { return `${STATUS_ICONS[s] ?? ''} ${s}`.trim(); }

type FormPart = { description: string; partNumber: string; qty: string; unitCost: string };
const EMPTY_PART: FormPart = { description: '', partNumber: '', qty: '1', unitCost: '0' };

type FormWorkLine = { description: string; type: string; qty: string; rate: string };
const EMPTY_WORK_LINE: FormWorkLine = { description: '', type: 'Labor', qty: '1', rate: '0' };
const WORK_LINE_TYPES = ['Labor', 'Parts', 'Service', 'Diagnostic', 'Other'] as const;

const EMPTY_FORM = {
  roNumber: '',
  jobCardId: '',
  invoiceNumber: '',
  customerName: '',
  customerId: '',
  vehicle: '',
  status: 'Open',
  concern: '',
  cause: '',
  correction: '',
  technician: '',
  laborHours: 0,
  partsTotal: 0,
  laborRate: SHOP_PRICING_DEFAULTS.laborRate,
  notes: '',
  currency: 'USD',
  openedDate: new Date().toISOString(),
  closedDate: null as string | null,
  suggestedHours: null as number | null,
  flatRateCost: null as number | null,
  laborSource: null as string | null,
  laborLookupAt: null as string | null,
  formParts: [{ ...EMPTY_PART }] as FormPart[],
  formWorkLines: [{ ...EMPTY_WORK_LINE }] as FormWorkLine[],
};

export function RepairOrdersView() {
  const { prefill } = useAppState();
  const dispatch = useAppDispatch();
  const { role, currentShop, shopId } = useShop();
  const isTech = role === 'technician';
  const intentIntake = useFeatureFlag('intent_intake');
  // Finishing an RO closes its job card; RO technicians copy to it. Default OFF.
  const roClosesJobCard = useFeatureFlag(RO_CLOSES_JOB_CARD_FLAG);
  // Colour each vehicle by the month it came in (RO opened date). Default OFF.
  const intakeColors = useFeatureFlag('intake_month_colors');

  // Role alone is not the answer. A shop can withhold invoicing or estimates
  // from managers in Role Permissions, and D1 Imports does — so `!isTech` let
  // a manager press buttons the domain layer then refused, and made a
  // successful sign-off look like a failure. Same resolution the write path
  // uses, so the button and the refusal cannot disagree.
  // Both questions, because RedlineD1 answers them separately: capabilities
  // say what a role may DO, role_permissions says what it may SEE. The owner
  // here removed the Invoices and Estimates MODULES from managers, which the
  // capability defaults never heard about — so an in-context button has to
  // satisfy both before it appears.
  const { can, canUseModule, loading: capsLoading } = useCapabilities(shopId);
  const canInvoice = !isTech && can('invoices.manage') && canUseModule('invoices');
  const canEstimate = !isTech && can('estimates.manage') && canUseModule('estimates');
  const [orders, setOrders] = useState<RepairOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<RepairOrder | null>(null);
  // D1 shops: every repair order also shows its total in LAK. One LAK rate per
  // currency (d1_lak_<code>_rate), per browser; with none saved, today's market rate.
  const D1_SHOP_IDS = new Set(['38d55fae-741b-4bac-b520-f96eed65bf38', '90b72748-bf01-4456-999f-f4ba48091606']);
  const isD1Shop = D1_SHOP_IDS.has(getShopId());
  const lakDailyCurrencies = isD1Shop && selected && !isTech ? lakRateCurrencies(roLakGroups(selected)) : [];
  const {
    rateFor: lakRateFor, updateRate: updateLakRate, dailyRateFor: lakDailyRateFor, effectiveRateFor: lakEffectiveRateFor,
  } = useLakRates(lakDailyCurrencies);
  // ro.status_changed / ro.pending_approval open the repair order itself.
  useAlertFocus('repair_order', orders, o => o.id, setSelected,
    id => setError(`Repair order ${id} is not in this location's list.`));
  const [customers, setCustomers] = useState<{ id: string; name: string }[]>([]);
  const [allVehicles, setAllVehicles] = useState<{ id: string; customerId: string; label: string }[]>([]);
  const [technicians, setTechnicians] = useState<Technician[]>([]);
  const [filterStatus, setFilterStatus] = useState('All');
  const [search, setSearch] = useState('');
  const [shopSettings, setShopSettings] = useState<ShopSettings | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [qaTarget, setQaTarget] = useState<RepairOrder | null>(null);
  const [wizardRO, setWizardRO] = useState<RepairOrder | null>(null);
  const [photoRO, setPhotoRO] = useState<RepairOrder | null>(null);
  const [currencyQuery, setCurrencyQuery] = useState('');
  const [currencyOpen, setCurrencyOpen] = useState(false);
  const [customerQuery, setCustomerQuery] = useState('');
  const [customerOpen, setCustomerOpen] = useState(false);
  const [addingCustomer, setAddingCustomer] = useState(false);
  const [vehicleQuery, setVehicleQuery] = useState('');
  const [vehicleOpen, setVehicleOpen] = useState(false);
  const [addingVehicle, setAddingVehicle] = useState(false);

  // Parts pull modal — shown before creating invoice or estimate
  type PullLine = {
    id: string; source: 'ro' | 'order' | 'quotation';
    description: string; partNumber: string; qty: number; unitCost: number; currency: string;
    isDuplicate: boolean;
  };
  const [pullModal, setPullModal] = useState<{
    ro: RepairOrder;
    target: 'invoice' | 'estimate';
    lines: PullLine[];
    selected: Set<string>;
    loading: boolean;
    creating: boolean;
  } | null>(null);

  useEffect(() => {
    if (!currentShop?.id) return;
    load();
    fetchCustomerNames().then(setCustomers).catch(() => {});
    fetchVehicles().then(vs => setAllVehicles(vs.map(v => ({ id: v.id, customerId: v.customerId, label: v.label })))).catch(() => {});
    fetchTechnicians(true).then(setTechnicians).catch(() => {});
    fetchShopSettings().then(setShopSettings).catch(() => {});
  }, [currentShop?.id]);

  // Deep-link: open a specific RO when notification "Open RO →" is clicked
  useEffect(() => {
    function handleOpenRO(e: Event) {
      const { roId, roNumber } = (e as CustomEvent).detail ?? {};
      if (!roId && !roNumber) return;
      setOrders(current => {
        const found = current.find(o => o.id === roId || o.roNumber === roNumber);
        if (found) { setSelected(found); setShowForm(false); }
        return current;
      });
    }
    window.addEventListener('open-ro', handleOpenRO);
    return () => window.removeEventListener('open-ro', handleOpenRO);
  }, []);

  // Deep-link: set status filter (e.g. from dashboard "pending action" click)
  useEffect(() => {
    function handleFilterStatus(e: Event) {
      const { status } = (e as CustomEvent).detail ?? {};
      if (status) setFilterStatus(status);
    }
    window.addEventListener('filter-ro-status', handleFilterStatus);
    return () => window.removeEventListener('filter-ro-status', handleFilterStatus);
  }, []);

  // Open new form pre-filled when navigated from Job Card → Repair Order
  useEffect(() => {
    if (!prefill?.customerName) return;
    nextRONumber().then(num => {
      // jobCardId is what links the repair order back to the job it came from.
      // It was never carried, so all 34 repair orders in production had an empty
      // job_card_id — the link existed only as a column nobody filled, which is
      // why cycle time from job card to completion cannot be measured today.
      //
      // The concern is seeded from the job card's service type so the technician
      // opens the form with the reason for the work already stated.
      setForm(f => ({
        ...f,
        roNumber:     num,
        customerName: prefill.customerName ?? '',
        customerId:   prefill.customerId ?? '',
        vehicle:      prefill.vehicle ?? '',
        jobCardId:    prefill.jobCardId ?? '',
        concern:      f.concern || (prefill.notes ?? ''),
      }));
      setEditingId(null);
      setShowForm(true);
      setSelected(null);
      dispatch({ type: 'CLEAR_PREFILL' });
    }).catch(() => {});
  }, [prefill]);

  async function load() {
    setLoading(true);
    try {
      const data = await fetchRepairOrders();
      setOrders(data);
      // An intake that just opened an RO asked for it by number; honour that
      // over "most recent" so staff land on the order they created.
      const wanted = takePendingRepairOrder();
      const focus = wanted ? data.find(o => o.roNumber === wanted) : undefined;
      if (focus) { setSelected(focus); setShowForm(false); }
      else if (data.length > 0) setSelected(data[0]);
    } catch (e: unknown) {
      setError('Load error: ' + (e instanceof Error ? e.message : ''));
    } finally { setLoading(false); }
  }

  function notify(msg: string) { setToast(msg); setTimeout(() => setToast(''), 3500); }

  /**
   * With ro_closes_job_card on, a completed RO closes its job card (linking
   * this RO's invoice, drafting none). Returns a line for the toast. Never
   * throws: the RO is complete whatever happens to the job card.
   */
  async function closeLinkedJobCard(ro: RepairOrder, invoiceNumber: string): Promise<string> {
    if (!roClosesJobCard || !ro.jobCardId) return '';
    try {
      const closedId = await closeJobCardForRepairOrder({ ...ro, status: 'Complete', invoiceNumber: invoiceNumber || '' });
      return closedId ? ` Job card ${closedId} closed.` : '';
    } catch (e: unknown) {
      try {
        const { logger } = await import('@/lib/logger');
        logger.error('repair-orders.closeLinkedJobCard failed', e, { roNumber: ro.roNumber, jobCardId: ro.jobCardId });
      } catch { /* reporting must not mask the original failure */ }
      return ` (Job card ${ro.jobCardId} is still open — close it from Job Cards.)`;
    }
  }

  /** With ro_closes_job_card on, the RO's technicians become the job card's. Never throws. */
  async function syncTechsToJobCard(jobCardId: string, technician: string) {
    if (!roClosesJobCard || !jobCardId) return;
    try { await syncJobCardTechnicians(jobCardId, technician); }
    catch (e: unknown) {
      try {
        const { logger } = await import('@/lib/logger');
        logger.error('repair-orders.syncTechsToJobCard failed', e, { jobCardId });
      } catch { /* reporting must not mask the original failure */ }
    }
  }

  async function handleAddCustomer(name: string) {
    if (!name || addingCustomer) return;
    setAddingCustomer(true);
    try {
      const created = await saveCustomer({ name, type: '', phone: '', email: '', address: '', tags: [], followUp: '', portalToken: null });
      setCustomers(prev => [...prev, { id: created.id, name: created.name }].sort((a, b) => a.name.localeCompare(b.name)));
      setForm(f => ({ ...f, customerId: created.id, customerName: created.name, vehicle: '' }));
      setCustomerQuery(''); setCustomerOpen(false);
      notify(`Customer "${created.name}" added.`);
    } catch (e: unknown) {
      setError('Failed to add customer: ' + (e instanceof Error ? e.message : ''));
    } finally {
      setAddingCustomer(false);
    }
  }

  async function handleAddVehicle(label: string) {
    if (!label || !form.customerId || addingVehicle) return;
    setAddingVehicle(true);
    try {
      const created = await saveVehicle({
        customerId: form.customerId, vin: '', label, trim: '', engine: '', transmission: '',
        mileage: '', plate: '', status: 'Active', recommendation: '',
      });
      setAllVehicles(prev => [...prev, { id: created.id, customerId: created.customerId, label: created.label }]);
      setForm(f => ({ ...f, vehicle: created.label }));
      setVehicleQuery(''); setVehicleOpen(false);
      notify(`Vehicle "${created.label}" added.`);
    } catch (e: unknown) {
      setError('Failed to add vehicle: ' + (e instanceof Error ? e.message : ''));
    } finally {
      setAddingVehicle(false);
    }
  }

  async function openNew() {
    const num = await nextRONumber();
    setForm({ ...EMPTY_FORM, roNumber: num, laborRate: shopSettings?.laborRate ?? SHOP_PRICING_DEFAULTS.laborRate, openedDate: new Date().toISOString() });
    setEditingId(null);
    setShowForm(true);
    setSelected(null);
  }

  function openEdit(ro: RepairOrder) {
    const fp: FormPart[] = ro.parts.length > 0
      ? ro.parts.map(p => ({ description: p.description, partNumber: p.partNumber, qty: String(p.qty), unitCost: String(p.unitCost) }))
      : [{ ...EMPTY_PART }];
    const fwl: FormWorkLine[] = ro.workLines && ro.workLines.length > 0
      ? ro.workLines.map(w => ({ description: w.description, type: w.type, qty: String(w.qty), rate: String(w.rate) }))
      : [{ ...EMPTY_WORK_LINE }];
    setForm({
      roNumber: ro.roNumber,
      jobCardId: ro.jobCardId,
      invoiceNumber: ro.invoiceNumber,
      customerName: ro.customerName,
      customerId: ro.customerId,
      vehicle: ro.vehicle,
      status: ro.status,
      concern: ro.concern,
      cause: ro.cause,
      correction: ro.correction,
      technician: ro.technician,
      laborHours: ro.laborHours,
      partsTotal: ro.partsTotal,
      laborRate: ro.laborRate,
      notes: ro.notes,
      currency: ro.currency,
      openedDate: ro.openedDate,
      closedDate: ro.closedDate,
      suggestedHours: ro.suggestedHours ?? null,
      flatRateCost: ro.flatRateCost ?? null,
      laborSource: ro.laborSource ?? null,
      laborLookupAt: ro.laborLookupAt ?? null,
      formParts: fp,
      formWorkLines: fwl,
    });
    setEditingId(ro.id);
    setShowForm(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!form.customerName) return setError('Customer name is required.');
    if (form.status === 'Complete' || form.status === 'Closed') return setError('Cannot set status to Complete or Closed directly — complete the QA sign-off process.');
    setSaving(true); setError('');
    try {
      const roParts: RoPart[] = form.formParts
        .filter(p => p.description.trim())
        .map(p => ({ description: p.description.trim(), partNumber: p.partNumber.trim(), qty: Number(p.qty) || 1, unitCost: Number(p.unitCost) || 0 }));
      const roWorkLines: WorkLine[] = form.formWorkLines
        .filter(w => w.description.trim())
        .map(w => ({ description: w.description.trim(), type: w.type as WorkLine['type'], qty: Number(w.qty) || 1, rate: Number(w.rate) || 0 }));
      const computedPartsTotal = calcPartsTotal(roParts);
      const saveData = { ...form, parts: roParts, workLines: roWorkLines, partsTotal: computedPartsTotal };
      if (editingId) {
        await updateRepairOrder(editingId, saveData);
        await syncTechsToJobCard(saveData.jobCardId || selected?.jobCardId || '', saveData.technician);
        const updated: RepairOrder = { ...selected!, ...saveData, id: editingId, createdAt: selected?.createdAt ?? '' };
        setOrders(prev => prev.map(r => r.id === editingId ? updated : r));
        setSelected(updated);
        notify(`${form.roNumber} updated.`);
      } else {
        const saved = await createRepairOrder(saveData);
        await syncTechsToJobCard(saved.jobCardId, saved.technician);
        setOrders(prev => [saved, ...prev]);
        setSelected(saved);
        notify(`${saved.roNumber} created.`);
      }
      setShowForm(false); setEditingId(null);
    } catch (e: unknown) {
      setError('Save failed: ' + (e instanceof Error ? e.message : ''));
    } finally { setSaving(false); }
  }

  async function handleStatusChange(ro: RepairOrder, status: string) {
    // Complete and Closed only reachable through QA modal
    if (status === 'Closed' || status === 'Complete') return;
    try {
      // Reopening a completed order clears its completion date, so it is not
      // reported as finished, and cannot reuse the old date when completed again.
      const clear = closedDateForStatusChange(status, ro.closedDate);
      await updateRepairOrder(ro.id, { status, ...(clear !== undefined ? { closedDate: clear } : {}) });
      const updated = { ...ro, status, ...(clear !== undefined ? { closedDate: null } : {}) };
      setOrders(prev => prev.map(r => r.id === ro.id ? updated : r));
      setSelected(updated);
      notify(`Status updated to ${status}.`);
      // The notification is recorded by a trigger on repair_orders, not from
      // here. Announcing it client-side only covered this one code path — the
      // QA modal returns above without reaching it, so completing or closing an
      // order never produced a notification at all. A trigger catches every
      // route that changes a status, including ones written later.
    } catch (e: unknown) { setError((e instanceof Error ? e.message : '')); }
  }


  async function handleQAApprove(ro: RepairOrder, checklist: QAItem[], miscItems: QAItem[], advisorName: string, qaNotes: string) {
    const now = new Date().toLocaleString();
    const allItems = [...checklist, ...miscItems];
    const passed = allItems.filter(i => i.passed === true).length;
    const failed = allItems.filter(i => i.passed === false).length;
    const repairText = checklist.map(i => `  [${i.passed ? '✓' : '✗'}] ${i.label}`).join('\n');
    const miscText   = miscItems.map(i => `  [${i.passed ? '✓' : '✗'}] ${i.label}`).join('\n');
    const signOff = `\n\n--- QA SIGN-OFF ---\nApproved by: ${advisorName}\nDate: ${now}\nResult: ${passed} passed / ${failed} failed\nRepair Verification:\n${repairText}\nVehicle Walk-Around:\n${miscText}${qaNotes ? `\nNotes: ${qaNotes}` : ''}`;
    try {
      // Completed now, so stamped now. A stale date from an earlier completion
      // (reopened since) must not be reused: it would report this work in the
      // wrong month. See lib/repairOrders/completionStamp.ts.
      const closedDate = completionDate(ro.status, ro.closedDate);
      const notes = (ro.notes || '') + signOff;
      await updateRepairOrder(ro.id, { status: 'Complete', notes, closedDate });
      if (ro.correction || ro.concern) {
        seedLaborGuide({ vehicle: ro.vehicle, jobDescription: ro.correction || ro.concern, laborHours: ro.laborHours, laborRate: ro.laborRate });
      }

      // Raise the Draft invoice here rather than leaving it to be remembered.
      // Completed work that nobody billed for is the failure this prevents.
      // It is a Draft: reviewed and sent by a human, never charged automatically.
      let invNumber = ro.invoiceNumber;
      let invoiceError = '';
      // Only attempt it if this person may raise invoices.
      //
      // Without this a manager whose shop withholds invoicing signed off
      // correctly and then got a red banner saying they lack a permission —
      // for an action they never asked to take. The sign-off succeeded; the
      // draft is simply somebody else's job. `capsLoading` keeps the old
      // behaviour while unresolved, so a slow read does not silently skip
      // invoicing for someone who does hold the permission.
      if (!invNumber && (canInvoice || capsLoading)) {
        try {
          invNumber = await draftInvoiceFor({ ...ro, notes });
          await updateRepairOrder(ro.id, { invoiceNumber: invNumber });
        } catch (e: unknown) {
          // The work is complete and signed off whatever happens here. Saying so
          // and flagging the invoice separately beats losing the sign-off.
          invNumber = ro.invoiceNumber;
          invoiceError = e instanceof Error ? e.message : 'unknown error';
          // RO-00036 completed on 2026-08-07 with no invoice and no trace of
          // why. A toast the operator may not read is not a record: this failure
          // costs money, so it goes somewhere that survives the page.
          try {
            const { logger } = await import('@/lib/logger');
            logger.error('repair-orders.autoDraftInvoice failed', e, { roNumber: ro.roNumber, roId: ro.id });
          } catch { /* reporting must not mask the original failure */ }
        }
      }

      const jcLine = await closeLinkedJobCard({ ...ro, notes }, invNumber);
      const updated = { ...ro, status: 'Complete', notes, closedDate, invoiceNumber: invNumber };
      setOrders(prev => prev.map(r => r.id === ro.id ? updated : r));
      setSelected(updated);
      if (invoiceError) {
        setError(`${ro.roNumber} is signed off and Complete, but the draft invoice could not be created: ${invoiceError}. Use "Convert to invoice" to raise it.${jcLine}`);
      } else if (!invNumber && !canInvoice) {
        // Not an error. The sign-off is the thing that was asked for and it
        // worked; invoicing is withheld from this role at this shop, which is
        // a setting somebody chose, not a fault to report in red.
        notify(
          `✓ QA signed off by ${advisorName}. ${ro.roNumber} marked Complete.`
          + ' Invoicing is not enabled for your role — an owner can raise it.' + jcLine,
        );
      } else {
        // Deliberately not a confirm: sign-off must never be blocked or lost,
        // and the invoice is a Draft that a human reviews before sending. But
        // the draft will total less than the work shown, so say which lines
        // need a quantity while the advisor is still here.
        const missing = unquantifiedWork(ro);
        notify(
          `✓ QA signed off by ${advisorName}. ${ro.roNumber} marked Complete — draft invoice ${invNumber} created.${jcLine}`
          + (missing.length
            ? ` ⚠ Add quantities before sending — ${missing.join('; ')}.`
            : ''),
        );
      }
      setWizardRO(updated as RepairOrder);
    } catch (e: unknown) { setError((e instanceof Error ? e.message : '')); }
  }

  async function handleQASendBack(ro: RepairOrder, advisorName: string, qaNotes: string) {
    const now = new Date().toLocaleString();
    const signOff = `\n\n--- QA RETURNED TO TECH ---\nReviewed by: ${advisorName}\nDate: ${now}${qaNotes ? `\nReason: ${qaNotes}` : ''}`;
    try {
      const clear = closedDateForStatusChange('In Progress', ro.closedDate);
      await updateRepairOrder(ro.id, { status: 'In Progress', notes: (ro.notes || '') + signOff, ...(clear !== undefined ? { closedDate: clear } : {}) });
      const updated = { ...ro, status: 'In Progress', notes: (ro.notes || '') + signOff, ...(clear !== undefined ? { closedDate: null } : {}) };
      setOrders(prev => prev.map(r => r.id === ro.id ? updated : r));
      setSelected(updated);
      notify(`↩ ${ro.roNumber} returned to technician.`);
    } catch (e: unknown) { setError((e instanceof Error ? e.message : '')); }
  }

  async function openPullModal(ro: RepairOrder, target: 'invoice' | 'estimate') {
    setPullModal({ ro, target, lines: [], selected: new Set(), loading: true, creating: false });
    try {
      const cn = ro.customerName?.toLowerCase() ?? '';
      const vh = ro.vehicle?.toLowerCase() ?? '';
      const [allOrders, allQuotes] = await Promise.all([fetchPartsOrders(), fetchPartsEstimates()]);

      const matchOrders = allOrders.filter(o =>
        o.customerName?.toLowerCase() === cn && (!vh || o.vehicle?.toLowerCase() === vh)
      );
      const matchQuotes = allQuotes.filter(q =>
        q.customerName?.toLowerCase() === cn && (!vh || q.vehicle?.toLowerCase() === vh)
      );

      type PullLine = { id: string; source: 'ro' | 'order' | 'quotation'; description: string; partNumber: string; qty: number; unitCost: number; currency: string; isDuplicate: boolean };
      const lines: PullLine[] = [];

      // RO inline parts
      ro.parts.forEach((p, i) => {
        lines.push({ id: `ro-${i}`, source: 'ro', description: p.description, partNumber: p.partNumber || '', qty: p.qty, unitCost: p.unitCost, currency: ro.currency, isDuplicate: false });
      });

      // Parts Orders
      matchOrders.forEach(o => {
        const items = o.lineItems?.length > 0 ? o.lineItems : [{ partName: o.partName, partNumber: o.partNumber, quantity: o.quantity, unitCost: o.unitCost }];
        items.forEach((item, i) => {
          lines.push({ id: `order-${o.id}-${i}`, source: 'order', description: item.partName || o.partName, partNumber: (item as { partNumber?: string }).partNumber || o.partNumber || '', qty: (item as { quantity?: number }).quantity ?? o.quantity, unitCost: (item as { unitCost?: number }).unitCost ?? o.unitCost, currency: o.currency || ro.currency, isDuplicate: false });
        });
      });

      // Parts Quotations
      matchQuotes.forEach(q => {
        const items = q.lineItems?.length > 0 ? q.lineItems : [{ partName: q.partName, partNumber: q.partNumber, quantity: q.quantity, unitCost: q.unitCost }];
        items.forEach((item, i) => {
          lines.push({ id: `quote-${q.id}-${i}`, source: 'quotation', description: item.partName || q.partName, partNumber: (item as { partNumber?: string }).partNumber || q.partNumber || '', qty: (item as { quantity?: number }).quantity ?? q.quantity, unitCost: (item as { unitCost?: number }).unitCost ?? q.unitCost, currency: q.currency || ro.currency, isDuplicate: false });
        });
      });

      // Detect duplicates: same description (case-insensitive) or same non-empty partNumber
      const seen = new Map<string, number>();
      lines.forEach((l, idx) => {
        const key = l.partNumber ? `pn:${l.partNumber.toLowerCase()}` : `desc:${l.description.toLowerCase()}`;
        const prev = seen.get(key);
        if (prev !== undefined) { lines[prev].isDuplicate = true; lines[idx].isDuplicate = true; }
        else seen.set(key, idx);
      });

      // Pre-select all non-duplicate; duplicates start unchecked so operator decides
      const selected = new Set(lines.filter(l => !l.isDuplicate).map(l => l.id));
      setPullModal({ ro, target, lines, selected, loading: false, creating: false });
    } catch {
      setPullModal(null);
      notify('Failed to fetch parts data.');
    }
  }

  async function handlePullCreate() {
    if (!pullModal) return;
    setPullModal(m => m ? { ...m, creating: true } : null);
    const { ro, target, lines, selected } = pullModal;
    const chosenParts = lines.filter(l => selected.has(l.id));
    // qty: ro.laborHours, not `|| 1`. This path used to substitute one hour
    // when none was recorded, which produced an invoice that looked right and
    // billed a number nobody chose — and disagreed with the QA sign-off path
    // below, which passes the 0 through. Both now carry what the order
    // actually says, and the invoice editor flags a priced line with no
    // quantity rather than quietly inventing one.
    const laborLine = { type: 'labor' as const, note: ro.roNumber, description: `Labor — ${ro.correction || ro.concern || 'Repair'}`, qty: ro.laborHours, rate: ro.laborRate || 0 };
    const partLines = chosenParts.map(p => ({ type: 'parts' as const, note: p.partNumber, description: p.description, qty: p.qty, rate: p.unitCost, currency: p.currency !== ro.currency ? p.currency : '' }));
    const allLines = [laborLine, ...partLines].filter(l => l.description);
    try {
      if (target === 'invoice') {
        const invNumber = await nextInvoiceNumber();
        await createInvoice({
          invoiceNumber: invNumber, customerName: ro.customerName, customerId: ro.customerId,
          // repairOrderId is what the unique index keys on — omit it and the
          // one-invoice-per-order guarantee is inert on this path.
          vehicle: ro.vehicle, jobCardId: ro.jobCardId, repairOrderId: ro.id, status: 'Draft', lines: allLines,
          discount: 0, shopSupplies: 0, taxRate: shopSettings?.defaultTaxRate ?? 0,
          notes: `Converted from ${ro.roNumber}. ${ro.notes}`.trim(), dueDate: '', paidDate: null, currency: ro.currency,
        });
        // Only advance to Complete if still in a workable state; preserve Closed/Void
        const newStatus = (ro.status === 'Closed' || ro.status === 'Void') ? ro.status : 'In Progress';
        await updateRepairOrder(ro.id, { invoiceNumber: invNumber });
        const updated = { ...ro, status: newStatus, invoiceNumber: invNumber };
        setOrders(prev => prev.map(r => r.id === ro.id ? updated : r));
        setSelected(updated);
        setPullModal(null);
        notify(`${ro.roNumber} → ${invNumber} created with ${chosenParts.length} part(s). Opening Invoices…`);
        setTimeout(() => dispatch({ type: 'SET_MODULE', module: 'invoices' }), 800);
      } else {
        const estNumber = await nextEstimateNumber();
        await createEstimate({
          estimateNumber: estNumber, customerName: ro.customerName, customerId: ro.customerId,
          // No repairOrderId here: an estimate is not an invoice, and a repair
          // order may legitimately produce several.
          vehicle: ro.vehicle, jobCardId: ro.jobCardId, status: 'Draft', lines: allLines,
          taxRate: 0, discount: 0, shopSupplies: 0,
          notes: `Created from ${ro.roNumber}.`, validUntil: '', approvedDate: null, currency: ro.currency,
        });
        setPullModal(null);
        notify(`Estimate ${estNumber} created with ${chosenParts.length} part(s). Opening Estimates…`);
        setTimeout(() => dispatch({ type: 'SET_MODULE', module: 'estimates' }), 800);
      }
    } catch (e: unknown) {
      setError('Create failed: ' + (e instanceof Error ? e.message : ''));
      setPullModal(m => m ? { ...m, creating: false } : null);
    }
  }

  /**
   * Creates a Draft invoice for a repair order and returns its number.
   *
   * Shared by the manual "Convert to invoice" action and the automatic draft
   * raised at QA sign-off, so the two cannot produce different invoices from
   * the same work.
   */
  /**
   * Lines on a repair order that are priced but not quantified.
   *
   * These are what turn into an invoice worth nothing: labour with a rate but
   * no hours, a part with a unit cost but no count. Reported after an invoice
   * listing THB 700 and THB 500 of work totalled THB 0.
   */
  function unquantifiedWork(ro: RepairOrder): string[] {
    const out: string[] = [];
    if (ro.laborRate > 0 && ro.laborHours === 0) out.push('Labour (rate set, no hours)');
    for (const p of ro.parts ?? []) {
      if (p.unitCost > 0 && p.qty === 0) out.push(`${p.description || 'Part'} (priced, no quantity)`);
    }
    return out;
  }

  async function draftInvoiceFor(ro: RepairOrder): Promise<string> {
    const invNumber = await nextInvoiceNumber();
    await createInvoice({
      invoiceNumber: invNumber,
      customerName: ro.customerName,
      customerId: ro.customerId,
      vehicle: ro.vehicle,
      jobCardId: ro.jobCardId,
      // What the unique index keys on. This is the path QA sign-off uses, so
      // without it the auto-draft could bill an order a second time.
      repairOrderId: ro.id,
      status: 'Draft',
      lines: [
        { type: 'labor' as const, note: ro.roNumber, description: `Labor — ${ro.correction || ro.concern}`, qty: ro.laborHours, rate: ro.laborRate },
        ...(ro.parts.length > 0
          ? ro.parts.map(p => ({ type: 'parts' as const, note: p.partNumber || '', description: `${p.description}${p.partNumber ? ` (${p.partNumber})` : ''}`, qty: p.qty, rate: p.unitCost }))
          : ro.partsTotal > 0 ? [{ type: 'parts' as const, note: '', description: 'Parts', qty: 1, rate: ro.partsTotal }] : []),
      ],
      discount: 0,
      shopSupplies: 0,
      taxRate: (shopSettings?.defaultTaxRate ?? 0),
      notes: `Converted from ${ro.roNumber}. ${ro.notes}`.trim(),
      dueDate: '',
      paidDate: null,
      currency: ro.currency,
    });
    return invNumber;
  }

  async function handleConvertToInvoice(ro: RepairOrder) {
    // QA sign-off now drafts the invoice, so this button can land on an order
    // that already has one. Billing the same job twice is the worse error.
    if (ro.invoiceNumber) {
      setError(`${ro.roNumber} is already invoiced as ${ro.invoiceNumber}. Open it under Invoices to edit or send it.`);
      return;
    }
    if (!confirm(`Convert ${ro.roNumber} to an invoice?`)) return;

    // Confirmed connectivity, checked now rather than read from the polled
    // status, which can be half a minute stale. Raising an invoice allocates a
    // number from a sequence before it inserts — starting that on a dead
    // connection burns a number and leaves the operator unsure whether the
    // invoice exists.
    if (!(await confirmOnline())) {
      setError('No connection to the server, so no invoice was created. Check the network and try again — nothing has changed.');
      return;
    }

    // Unlike QA sign-off, this action exists to raise the invoice, so it is
    // the right moment to stop and ask. Nothing has been written yet.
    const missing = unquantifiedWork(ro);
    if (missing.length > 0) {
      const ok = confirm(
        `${ro.roNumber} has priced work with no quantity, so the invoice will total less than the work shown:\n\n` +
        missing.map(m => `  • ${m}`).join('\n') +
        `\n\nCreate the invoice anyway?`,
      );
      if (!ok) return;
    }

    try {
      const invNumber = await draftInvoiceFor(ro);
      // An order already completed keeps the date it was completed; one being
      // completed by this action is stamped now.
      const closedDate = completionDate(ro.status, ro.closedDate);
      await updateRepairOrder(ro.id, { status: 'Complete', invoiceNumber: invNumber, closedDate });
      const jcLine = await closeLinkedJobCard(ro, invNumber);
      const updated = { ...ro, status: 'Complete', invoiceNumber: invNumber, closedDate };
      setOrders(prev => prev.map(r => r.id === ro.id ? updated : r));
      setSelected(updated);
      notify(`${ro.roNumber} → ${invNumber} created.${jcLine} Opening Invoices…`);
      setTimeout(() => dispatch({ type: 'SET_MODULE', module: 'invoices' }), 800);
    } catch (e: unknown) { setError('Convert failed: ' + (e instanceof Error ? e.message : '')); }
  }

  async function handleApplyFlatRate(ro: RepairOrder, hours: number) {
    try {
      await updateRepairOrder(ro.id, {
        laborHours: hours,
        suggestedHours: hours,
        laborLookupAt: new Date().toISOString(),
        laborSource: 'internal',
      });
      const updated = { ...ro, laborHours: hours, suggestedHours: hours };
      setOrders(prev => prev.map(r => r.id === ro.id ? updated : r));
      setSelected(updated);
      notify(`Labor hours updated to ${hours} (industry standard).`);
    } catch (e: unknown) { setError('Apply failed: ' + (e instanceof Error ? e.message : '')); }
  }

  async function handleDelete(ro: RepairOrder) {
    if (!confirm(`Delete ${ro.roNumber}?`)) return;
    try {
      await deleteRepairOrder(ro.id);
      setOrders(prev => prev.filter(r => r.id !== ro.id));
      setSelected(orders.find(r => r.id !== ro.id) ?? null);
      notify(`${ro.roNumber} deleted.`);
    } catch (e: unknown) { setError((e instanceof Error ? e.message : '')); }
  }

  // Declared above `filtered`, which calls it. As a const arrow function
  // defined after its first use it sat in the temporal dead zone, so selecting
  // the "Not invoiced" filter threw ReferenceError and took the whole Repair
  // Orders page down. The tile rendered fine because the count is computed
  // after the declaration — only the filter path crashed.
  const isUninvoiced = (r: RepairOrder) => (r.status === 'Complete' || r.status === 'Closed') && !r.invoiceNumber;

  const filtered = orders.filter(ro => {
    const archived = isArchivedRO(ro);
    const matchStatus = filterStatus === 'Archived'
      ? archived
      : archived
        ? false // archived ROs only show under the Archived tab, keeping every other list short
        : filterStatus === 'All'
          || (filterStatus === 'Pending' && (ro.status === 'Pending Approval' || ro.status === 'Pending Parts'))
          // Cuts across status rather than being one: an order is uninvoiced
          // whether it is Complete or Closed.
          || (filterStatus === 'Uninvoiced' && isUninvoiced(ro))
          || ro.status === filterStatus;
    const matchSearch = !search || [ro.roNumber, ro.customerName, ro.vehicle, ro.technician]
      .some(v => v.toLowerCase().includes(search.toLowerCase()));
    return matchStatus && matchSearch;
  });

  const roPage = usePagination(filtered, { pageSize: 25 });

  const archivedCount = orders.filter(isArchivedRO).length;
  const openCount = orders.filter(r => r.status === 'Open' || r.status === 'In Progress').length;
  const pendingCount = orders.filter(r => r.status === 'Pending Parts' || r.status === 'Pending Approval').length;
  const completeCount = orders.filter(r => (r.status === 'Complete' || r.status === 'Closed') && !isArchivedRO(r)).length;
  const uninvoicedCount = orders.filter(r => isUninvoiced(r) && !isArchivedRO(r)).length;
  const totalLabor = orders.filter(r => r.status !== 'Void').reduce((s, r) => s + r.laborHours * r.laborRate, 0);

  return (
    <>
      {toast && <div className="toast toast-visible">{toast}</div>}

      {/* Stats — click to filter */}
      <div className="grid cols-4" style={{ marginBottom: 16 }}>
        {[
          { label: 'Open / In Progress', count: openCount,    color: '#2196f3', filter: 'In Progress' },
          { label: 'Pending',            count: pendingCount, color: '#f59e0b', filter: 'Pending' },
          { label: 'Complete / Closed',  count: completeCount,color: '#4caf50', filter: 'Complete' },
          // Finished work nobody billed for. It was 20 of 21 when this was
          // added, and invisible: the only way to find them was to open each
          // order and notice the absence of an invoice number.
          { label: 'Not invoiced',       count: uninvoicedCount, color: '#dc2626', filter: 'Uninvoiced' },
        ].map(({ label, count, color, filter }) => {
          const active = filterStatus === filter;
          return (
            <button
              key={label}
              onClick={() => { setFilterStatus(active ? 'All' : filter); setSelected(null); }}
              style={{
                padding: 16, borderRadius: 12, border: active ? `2px solid ${color}` : '1px solid rgba(255,255,255,0.12)',
                background: 'linear-gradient(135deg, #7a1414 0%, #1a0505 100%)',
                cursor: 'pointer', textAlign: 'left', transition: 'all .15s',
                boxShadow: active ? `0 0 0 3px ${color}22` : '0 2px 10px rgba(0,0,0,0.2)',
              }}
            >
              <div style={{ fontSize: 11, color: active ? color : 'rgba(255,255,255,0.68)', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 700, display: 'flex', justifyContent: 'space-between' }}>
                <span>{label}</span>
                {active && <span style={{ fontSize: 10 }}>✕ clear</span>}
              </div>
              <div style={{ fontSize: 28, fontWeight: 800, color, marginTop: 4 }}>{count}</div>
              <div style={{ fontSize: 11, color: active ? color : 'rgba(255,255,255,0.68)', marginTop: 2 }}>
                {active ? 'Showing filtered list' : 'Click to filter'}
              </div>
            </button>
          );
        })}
        {!isTech && (
          <div className="card card-hero" style={{ padding: 16 }}>
            <div style={{ fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Total Labor Value</div>
            <div style={{ fontSize: 20, fontWeight: 800, marginTop: 4 }}>${totalLabor.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
          </div>
        )}
      </div>

      {error && (
        <p style={{ color: 'var(--danger)', padding: '10px 14px', background: '#fff0f0', borderRadius: 6, marginBottom: 12 }}>
          {error} <button onClick={() => setError('')} style={{ marginLeft: 8, background: 'none', border: 'none', cursor: 'pointer', color: 'var(--danger)' }}>✕</button>
        </p>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.5fr', gap: 16, alignItems: 'start' }}>

        {/* ── Left: RO List ── */}
        <Panel title="Repair Orders" hint="Click an RO to view the full 3C worksheet">
          {/* Most Recent */}
          {orders.length > 0 && (
            <div onClick={() => { setSelected(orders[0]); setShowForm(false); }}
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', borderRadius: 10, background: 'rgba(204,0,0,0.07)', border: '1px solid rgba(204,0,0,0.25)', marginBottom: 12, cursor: 'pointer' }}>
              <div>
                <span className="section-label" style={{ display: 'inline-block' }}>⚡ Most Recent</span>
                <div style={{ fontSize: 14, fontWeight: 600, marginTop: 2 }}>{orders[0].roNumber} — {orders[0].customerName}</div>
                <div style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>{orders[0].vehicle} · <TechPills value={orders[0].technician} /></div>
              </div>
              <div style={{ textAlign: 'right' }}>
                {!isTech && <div style={{ fontWeight: 700 }}>{formatMoney(calcROTotal(orders[0]), orders[0].currency)}</div>}
                <span style={{ fontSize: 11, fontWeight: 700, color: STATUS_COLORS[orders[0].status] || '#888' }}>{statusLabel(orders[0].status)}</span>
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search RO, customer, vehicle…" className="search" style={{ flex: 1, minWidth: 120 }} />
            <button className="btn btn-primary" onClick={openNew}>+ New RO</button>
          </div>
          <div style={{ marginBottom: 14 }}>
            <FilterPills
              statuses={['All', ...RO_STATUSES, 'Archived']}
              active={filterStatus}
              onChange={setFilterStatus}
              counts={{
                All: orders.length - archivedCount,
                ...Object.fromEntries(RO_STATUSES.map(s => [s, orders.filter(o => o.status === s && !isArchivedRO(o)).length])),
                Archived: archivedCount,
              }}
            />
          </div>
          {archivedCount > 0 && filterStatus !== 'Archived' && (
            <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: -8, marginBottom: 14 }}>
              🗃️ {archivedCount} completed/closed RO{archivedCount === 1 ? '' : 's'} {ARCHIVE_AFTER_DAYS}+ days old {archivedCount === 1 ? 'is' : 'are'} tucked away in <button type="button" onClick={() => setFilterStatus('Archived')} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--accent)', fontWeight: 600, cursor: 'pointer', fontSize: 12, textDecoration: 'underline' }}>Archived</button>.
            </p>
          )}


          {intakeColors && roPage.pageItems.length > 0 && (
            <div style={{ marginTop: -6, marginBottom: 12 }}>
              <IntakeMonthLegend months={intakeMonthsIn(roPage.pageItems.map(ro => ro.openedDate))} />
            </div>
          )}

          {loading && <p style={{ color: 'var(--muted)' }}>Loading repair orders…</p>}
          {!loading && filtered.length === 0 && (
            <p style={{ color: 'var(--muted)', textAlign: 'center', padding: 20 }}>
              {orders.length === 0 ? 'No repair orders yet. Create your first one.' : 'No ROs match your filter.'}
            </p>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {roPage.pageItems.map(ro => {
              const isSelected = selected?.id === ro.id;
              const isLatest = ro.id === orders[0]?.id;
              return (
                <div key={ro.id} onClick={() => { setSelected(ro); setShowForm(false); }}
                  style={{ padding: intakeColors ? '12px 14px 12px 18px' : '12px 14px', borderRadius: 10, cursor: 'pointer', border: `1px solid ${isSelected ? 'var(--accent)' : 'var(--line)'}`, background: isSelected ? 'rgba(204,0,0,0.06)' : 'var(--surface-soft)', transition: 'all 0.15s', boxShadow: intakeColors ? intakeStripe(ro.openedDate) : undefined }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <strong style={{ fontSize: 14 }}>{ro.roNumber}</strong>
                      <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 700, color: STATUS_COLORS[ro.status] || '#888', textTransform: 'uppercase' }}>{statusLabel(ro.status)}</span>
                      {isLatest && <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 700, color: 'var(--accent)', background: 'rgba(204,0,0,0.1)', padding: '1px 6px', borderRadius: 10 }}>LATEST</span>}
                      <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 2 }}>{ro.customerName}</div>
                      <div style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>{ro.vehicle} {ro.technician ? <><span>·</span><TechPills value={ro.technician} /></> : ''}</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      {!isTech && <div style={{ fontWeight: 700, fontSize: 14 }}>{formatMoney(calcROTotal(ro), ro.currency)}</div>}
                      <div style={{ fontSize: 11, color: 'var(--muted)', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 5, marginTop: 2 }}>
                        {intakeColors && <IntakeMonthTag date={ro.openedDate} />}
                        {fmt(ro.openedDate)}
                      </div>
                    </div>
                  </div>
                  {ro.concern && <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 6, borderTop: '1px solid var(--line)', paddingTop: 6 }}>🔴 {ro.concern.slice(0, 80)}{ro.concern.length > 80 ? '…' : ''}</div>}
                </div>
              );
            })}
          </div>
          <Pagination
            page={roPage.page} totalPages={roPage.totalPages} totalItems={roPage.totalItems}
            startIndex={roPage.startIndex} endIndex={roPage.endIndex}
            hasPrev={roPage.hasPrev} hasNext={roPage.hasNext}
            onPrev={roPage.prevPage} onNext={roPage.nextPage}
            onFirst={roPage.goToFirst} onLast={roPage.goToLast} onPage={roPage.setPage}
          />
        </Panel>

        {/* ── Right: RO Detail ── */}
        {selected && !showForm && (
          <div>
            {/* Action bar — role-based */}
            <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>

              {/* Status display / dropdown — techs see read-only badge; others get limited dropdown */}
              {isTech ? (
                <span style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-soft)', fontWeight: 700, fontSize: 13, color: STATUS_COLORS[selected.status] || '#888' }}>
                  {statusLabel(selected.status)}
                </span>
              ) : (
                <select value={selected.status} onChange={e => handleStatusChange(selected, e.target.value)}
                  style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-soft)', color: 'var(--text)', fontWeight: 600 }}>
                  {/* SA/Manager/Owner: can set any status except Complete/Closed (those go through QA) */}
                  {RO_STATUSES.filter(s => s !== 'Complete' && s !== 'Closed').map(s => <option key={s} value={s}>{statusLabel(s)}</option>)}
                  {(selected.status === 'Complete' || selected.status === 'Closed') && <option value={selected.status}>{statusLabel(selected.status)}</option>}
                </select>
              )}

              <button className="btn btn-primary" onClick={() => openEdit(selected)}>✏️ Edit</button>
              <button className="btn" onClick={() => setShowPreview(true)}>👁 Preview</button>
              <button className="btn" onClick={() => setPhotoRO(selected)}>📷 Photos</button>

              {/* TECH: Submit work done → Pending Approval */}
              {isTech && ['Open', 'In Progress', 'Pending Parts'].includes(selected.status) && (
                <button className="btn" style={{ background: 'rgba(245,158,11,0.12)', color: '#b45309', border: '1px solid #f59e0b', fontWeight: 700 }}
                  onClick={async () => {
                    try {
                      await updateRepairOrder(selected.id, { status: 'Pending Approval' });
                      const updated = { ...selected, status: 'Pending Approval' };
                      setOrders(prev => prev.map(r => r.id === selected.id ? updated : r));
                      setSelected(updated);
                      notify(`${selected.roNumber} submitted for SA review.`);
                    } catch (e: unknown) { setError((e instanceof Error ? e.message : '')); }
                  }}>
                  ✓ Submit for SA Review
                </button>
              )}

              {/* SA / MANAGER / OWNER: QA Sign-Off when Pending Approval */}
              {!isTech && selected.status === 'Pending Approval' && (
                <button className="btn" style={{ background: 'rgba(245,158,11,0.12)', color: '#b45309', border: '2px solid #f59e0b', fontWeight: 800, fontSize: 13 }}
                  onClick={() => setQaTarget(selected)}>
                  🔍 QA Sign-Off
                </button>
              )}

              {/* SA / MANAGER / OWNER: the same button, disabled, before the tech submits.
                  Rendering nothing here is what made the workflow unreadable — an owner
                  saw no way to finish the order and no reason why, which is
                  indistinguishable from the feature being broken. */}
              {!isTech && ['Open', 'In Progress', 'Pending Parts'].includes(selected.status) && (
                <button className="btn" disabled
                  title="The technician must submit this repair order for review before it can be signed off."
                  style={{ background: 'var(--surface-soft)', color: 'var(--muted)', border: '1px dashed var(--line)', fontWeight: 700, fontSize: 13, cursor: 'not-allowed' }}>
                  🔍 QA Sign-Off — awaiting technician submission
                </button>
              )}

              {/* SA / MANAGER / OWNER: re-open QA if Complete but no sign-off recorded */}
              {!isTech && selected.status === 'Complete' && !selected.notes?.includes('QA SIGN-OFF') && (
                <button className="btn" style={{ background: 'rgba(245,158,11,0.1)', color: '#b45309', border: '1px solid rgba(245,158,11,0.4)', fontWeight: 700 }}
                  onClick={() => setQaTarget(selected)}>
                  ⚠ Complete QA Sign-Off
                </button>
              )}

              {/* Finished work that was never billed.
                  RO-00036 signed off cleanly and produced no invoice, and
                  nothing on screen said so afterwards — the only signal was a
                  toast that had long since gone. 20 of 21 completed orders are
                  in this state. A standing prompt is the difference between a
                  missed invoice and an unnoticed one. */}
              {canInvoice && (selected.status === 'Complete' || selected.status === 'Closed') && !selected.invoiceNumber && (
                <button className="btn" style={{ background: 'rgba(220,38,38,0.12)', color: '#dc2626', border: '1px solid rgba(220,38,38,0.45)', fontWeight: 800 }}
                  onClick={() => handleConvertToInvoice(selected)}>
                  ⚠ Not invoiced — raise invoice
                </button>
              )}

              {/* Create Estimate from RO — pulls all parts from orders/quotations */}
              {canEstimate && (
                <button className="btn" style={{ background: 'rgba(33,150,243,0.08)', color: '#2196f3', border: '1px solid #2196f344', fontWeight: 700 }}
                  onClick={() => openPullModal(selected, 'estimate')}>
                  📋 Create Estimate
                </button>
              )}

              {/* Create Invoice. Gated on the capability, not the role: a shop
                  may withhold invoicing from managers in Role Permissions. */}
              {canInvoice && selected.status !== 'Closed' && selected.status !== 'Void' && !selected.invoiceNumber && (
                <button className="btn" style={{ background: 'rgba(33,150,243,0.1)', color: '#2196f3', border: '1px solid #2196f344', fontWeight: 700 }}
                  onClick={() => openPullModal(selected, 'invoice')}>
                  ⚡ Create Invoice
                </button>
              )}
              {/* View linked invoice */}
              {selected.invoiceNumber && (
                <button className="btn" style={{ background: 'rgba(76,175,80,0.08)', color: '#16a34a', border: '1px solid #16a34a44', fontWeight: 700 }}
                  onClick={() => {
                    dispatch({ type: 'SET_MODULE', module: 'invoices' });
                    setTimeout(() => window.dispatchEvent(new CustomEvent('open-invoice', { detail: { invoiceNumber: selected.invoiceNumber } })), 80);
                  }}>
                  🧾 View {selected.invoiceNumber}
                </button>
              )}

              {/* Repair Intelligence — shown on Complete/Closed */}
              {(selected.status === 'Complete' || selected.status === 'Closed') && (
                <button className="btn" style={{ background: 'rgba(76,175,80,0.1)', color: '#4caf50', border: '1px solid #4caf5044', fontWeight: 700 }}
                  onClick={() => setWizardRO(selected)}>
                  + Repair Intelligence Case
                </button>
              )}

              {/* Return Job — shown to non-tech on closed/complete */}
              {!isTech && (selected.status === 'Closed' || selected.status === 'Complete') && (
                <button className="btn" style={{ background: 'rgba(245,158,11,0.08)', color: '#b45309', border: '1px solid #f59e0b', fontWeight: 700 }}
                  onClick={() => dispatch({ type: 'OPEN_NEW_JOB_CARD', prefill: { customerName: selected.customerName, vehicle: selected.vehicle, notes: `↩ RETURN JOB — Original: ${selected.roNumber}. Original issue: ${selected.concern || selected.correction || ''}`.trim() } })}>
                  ↩ Return Job
                </button>
              )}

              <button className="btn" style={{ color: 'var(--danger)', marginLeft: 'auto' }} onClick={() => handleDelete(selected)}>Delete</button>
            </div>

            {/* RO Detail Card — 3C Worksheet */}
            <div style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 14, padding: 28 }}>
              {/* Header */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24, paddingBottom: 20, borderBottom: '2px solid var(--accent)' }}>
                <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
                  {shopSettings?.logoUrl && <StorageImage url={shopSettings.logoUrl} alt="Logo" style={{ height: 48, maxWidth: 110, objectFit: 'contain', borderRadius: 6 }} />}
                  <div>
                    <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--accent)' }}>{shopSettings?.companyName || 'RedlineD1'}</div>
                    {shopSettings?.address && <div style={{ fontSize: 11, color: 'var(--muted)', whiteSpace: 'pre-line' }}>{shopSettings.address}</div>}
                    {shopSettings?.phone && <div style={{ fontSize: 11, color: 'var(--muted)' }}>📞 {shopSettings.phone}</div>}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div className="section-label">Repair Order</div>
                  <div style={{ fontSize: 22, fontWeight: 800 }}>{selected.roNumber}</div>
                  <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 10px', borderRadius: 20, background: (STATUS_COLORS[selected.status] || '#888') + '22', color: STATUS_COLORS[selected.status] || '#888' }}>{statusLabel(selected.status)}</span>
                  <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6, lineHeight: 1.7 }}>
                    Opened: {fmt(selected.openedDate)}<br />
                    {selected.closedDate && <span style={{ color: '#4caf50' }}>Closed: {fmt(selected.closedDate)}</span>}
                  </div>
                </div>
              </div>

              {/* Customer + Vehicle */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 16, marginBottom: 24 }}>
                <div style={{ background: 'var(--surface-soft)', borderRadius: 10, padding: '12px 16px' }}>
                  <div className="section-label" style={{ marginBottom: 6 }}>Customer</div>
                  <div style={{ fontWeight: 600 }}>{selected.customerName}</div>
                </div>
                <div style={{ background: 'var(--surface-soft)', borderRadius: 10, padding: '12px 16px' }}>
                  <div className="section-label" style={{ marginBottom: 6 }}>Vehicle</div>
                  <div style={{ fontWeight: 600 }}>{selected.vehicle || '—'}</div>
                </div>
                <div style={{ background: 'var(--surface-soft)', borderRadius: 10, padding: '12px 16px' }}>
                  <div className="section-label" style={{ marginBottom: 6 }}>Technician</div>
                  <TechPills value={selected.technician} gap={4} />
                  {intentIntake && !isTech && !selected.technician?.trim() && isActiveRepairOrderStatus(selected.status) && (
                    <button type="button" className="btn btn-primary" onClick={() => openEdit(selected)}
                      style={{ marginTop: 8, minHeight: 36, fontSize: 13 }}>
                      Assign technician
                    </button>
                  )}
                  {selected.jobCardId && <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>JC: {selected.jobCardId}</div>}
                </div>
              </div>

              {/* 3C Worksheet */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 24 }}>
                {[
                  { color: '#f44336', label: '🔴 Concern', text: selected.concern, bg: 'rgba(244,67,54,0.05)', border: 'rgba(244,67,54,0.2)' },
                  { color: '#ff9800', label: '🟡 Cause', text: selected.cause, bg: 'rgba(255,152,0,0.05)', border: 'rgba(255,152,0,0.2)' },
                  { color: '#4caf50', label: '🟢 Correction', text: selected.correction, bg: 'rgba(76,175,80,0.05)', border: 'rgba(76,175,80,0.2)' },
                ].map(({ label, text, bg, border }) => (
                  <div key={label} style={{ background: bg, border: `1px solid ${border}`, borderRadius: 10, padding: '14px 16px' }}>
                    <div className="section-label" style={{ marginBottom: 6 }}>{label}</div>
                    <div style={{ fontSize: 14, lineHeight: 1.6 }}>{text || <span style={{ color: 'var(--muted)', fontStyle: 'italic' }}>Not recorded</span>}</div>
                  </div>
                ))}
              </div>

              {/* QA sign-off summary — shown after sign-off is complete */}
              {selected.notes?.includes('QA SIGN-OFF') && (
                <div style={{ border: '1px solid rgba(76,175,80,0.4)', borderRadius: 10, background: 'rgba(76,175,80,0.06)', padding: '12px 16px', marginTop: 16 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#4caf50', marginBottom: 4 }}>✓ QA Sign-Off Recorded</div>
                  <div style={{ fontSize: 11, color: 'var(--muted)', whiteSpace: 'pre-wrap' }}>{selected.notes.split('--- QA').slice(1).map(s => '--- QA' + s).join('\n')}</div>
                </div>
              )}

              {/* Parts list — shown to everyone */}
              {selected.parts.length > 0 && (
                <div style={{ background: 'var(--surface-soft)', borderRadius: 10, padding: '14px 18px', marginBottom: 16 }}>
                  <div className="section-label">Parts to Install</div>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--line)' }}>
                        {['Description', 'Part #', 'Qty', 'Unit Cost', 'Total'].map(h => (
                          <th key={h} style={{ textAlign: 'left', padding: '4px 8px', fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase' }}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {selected.parts.map((p, i) => (
                        <tr key={i} style={{ borderBottom: '1px solid var(--line)' }}>
                          <td style={{ padding: '7px 8px', fontWeight: 500 }}>{p.description}</td>
                          <td style={{ padding: '7px 8px', color: 'var(--muted)' }}>{p.partNumber || '—'}</td>
                          <td style={{ padding: '7px 8px' }}>{p.qty}</td>
                          <td style={{ padding: '7px 8px' }}>{formatMoney(p.unitCost, selected.currency)}</td>
                          <td style={{ padding: '7px 8px', fontWeight: 700 }}>{formatMoney(p.qty * p.unitCost, selected.currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Labor + Parts — hidden for technicians */}
              {!isTech && (
                <div style={{ background: 'var(--surface-soft)', borderRadius: 10, padding: '16px 20px', marginBottom: 16 }}>
                  <div className="section-label" style={{ marginBottom: 12 }}>Charges</div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 16 }}>
                    <div>
                      <div style={{ fontSize: 12, color: 'var(--muted)' }}>Labor</div>
                      <div style={{ fontWeight: 600 }}>{selected.laborHours} hrs × {formatMoney(selected.laborRate, selected.currency)}</div>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>{formatMoney(selected.laborHours * selected.laborRate, selected.currency)}</div>
                    </div>
                    <div>
                      <div style={{ fontSize: 12, color: 'var(--muted)' }}>Parts</div>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>{formatMoney(selected.partsTotal, selected.currency)}</div>
                    </div>
                    <div style={{ borderLeft: '2px solid var(--accent)', paddingLeft: 16 }}>
                      <div style={{ fontSize: 12, color: 'var(--muted)' }}>Total</div>
                      <div style={{ fontWeight: 800, fontSize: 20, color: 'var(--accent)' }}>{formatMoney(calcROTotal(selected), selected.currency)}</div>
                      {selected.invoiceNumber && <div style={{ fontSize: 11, color: '#4caf50', marginTop: 4 }}>→ {selected.invoiceNumber}</div>}
                    </div>
                  </div>
                  {/* Total in LAK — D1 shops only */}
                  {(() => {
                    const lakGroups = roLakGroups(selected);
                    return isD1Shop && needsLakTotal(lakGroups) && (
                      <LakTotalBox groups={lakGroups} rateFor={lakRateFor} dailyRateFor={lakDailyRateFor} onRateChange={updateLakRate} />
                    );
                  })()}
                </div>
              )}

              {selected.notes && (
                <div style={{ paddingTop: 14, borderTop: '1px solid var(--line)' }}>
                  <div className="section-label" style={{ marginBottom: 6 }}>Internal Notes</div>
                  <p style={{ fontSize: 13, color: 'var(--muted)', margin: 0 }}>{selected.notes}</p>
                </div>
              )}

              {/* Owner-only flat-rate comparison — invisible to all other roles */}
              <OwnerInsights
                serviceType={selected.correction || selected.concern || selected.cause}
                vehicle={selected.vehicle}
                currentHours={selected.laborHours}
                parts={selected.parts}
                onApply={(hours) => handleApplyFlatRate(selected, hours)}
              />
            </div>
          </div>
        )}

        {!selected && !showForm && !loading && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 300, color: 'var(--muted)', fontSize: 14 }}>
            Select a repair order to view the worksheet
          </div>
        )}
      </div>

      {/* ── Preview Modal ── */}
      {showPreview && selected && (
        <div onClick={e => { if (e.target === e.currentTarget) setShowPreview(false); }} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)', zIndex: 1000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '40px 20px', overflowY: 'auto' }}>
          <div style={{ background: '#fff', color: '#111', borderRadius: 14, width: '100%', maxWidth: 720, padding: 48, position: 'relative', boxShadow: '0 24px 80px rgba(0,0,0,0.4)' }}>
            <button onClick={() => setShowPreview(false)} style={{ position: 'absolute', top: 16, right: 16, background: '#f0f0f0', border: 'none', borderRadius: 8, padding: '6px 14px', cursor: 'pointer', fontSize: 15 }}>✕ Close</button>
            <button onClick={() => { setShowPreview(false); window.print(); }}
              onMouseEnter={e => { e.currentTarget.style.background = '#cc0000'; e.currentTarget.style.color = '#fff'; }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#cc0000'; }}
              style={{ position: 'absolute', top: 16, right: 100, background: 'transparent', border: '2px solid #cc0000', borderRadius: 999, padding: '6px 14px', cursor: 'pointer', fontSize: 13, color: '#cc0000', fontWeight: 600, transition: 'background .15s, color .15s' }}>🖨 Print</button>

            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 32, paddingBottom: 24, borderBottom: '3px solid #cc0000' }}>
              <div style={{ display: 'flex', gap: 16 }}>
                {shopSettings?.logoUrl && <StorageImage url={shopSettings.logoUrl} alt="Logo" style={{ height: 56, maxWidth: 130, objectFit: 'contain' }} />}
                <div>
                  <div style={{ fontSize: 24, fontWeight: 900, color: '#cc0000' }}>{shopSettings?.companyName || 'RedlineD1'}</div>
                  {shopSettings?.address && <div style={{ fontSize: 12, color: '#555', whiteSpace: 'pre-line', marginTop: 4 }}>{shopSettings.address}</div>}
                  {shopSettings?.phone && <div style={{ fontSize: 12, color: '#555' }}>📞 {shopSettings.phone}</div>}
                  {shopSettings?.email && <div style={{ fontSize: 12, color: '#555' }}>✉️ {shopSettings.email}</div>}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 11, color: '#888', textTransform: 'uppercase', fontWeight: 700 }}>Repair Order</div>
                <div style={{ fontSize: 28, fontWeight: 900 }}>{selected.roNumber}</div>
                <span style={{ fontSize: 12, fontWeight: 700, padding: '3px 12px', borderRadius: 20, background: (STATUS_COLORS[selected.status] || '#888') + '22', color: STATUS_COLORS[selected.status] || '#888' }}>{statusLabel(selected.status)}</span>
                <div style={{ fontSize: 12, color: '#666', marginTop: 8 }}>
                  Opened: {fmt(selected.openedDate)}<br />
                  {selected.closedDate && <>Closed: {fmt(selected.closedDate)}</>}
                </div>
              </div>
            </div>

            {/* Customer / Vehicle / Tech */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 16, marginBottom: 28 }}>
              {[['Customer', selected.customerName], ['Vehicle', selected.vehicle], ['Technician', selected.technician || '—']].map(([label, val]) => (
                <div key={label} style={{ background: '#f8f8f8', borderRadius: 10, padding: '12px 16px' }}>
                  <div style={{ fontSize: 10, fontWeight: 800, color: '#888', textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 6 }}>{label}</div>
                  <div style={{ fontWeight: 600 }}>{val}</div>
                </div>
              ))}
            </div>

            {/* 3C */}
            {[
              { label: '🔴 Concern (Customer Complaint)', text: selected.concern, bg: '#fff5f5', border: '#fecaca' },
              { label: '🟡 Cause (Technician Finding)', text: selected.cause, bg: '#fffbeb', border: '#fde68a' },
              { label: '🟢 Correction (Work Performed)', text: selected.correction, bg: '#f0fdf4', border: '#bbf7d0' },
            ].map(({ label, text, bg, border }) => (
              <div key={label} style={{ background: bg, border: `1px solid ${border}`, borderRadius: 10, padding: '14px 18px', marginBottom: 12 }}>
                <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: '#555', marginBottom: 8 }}>{label}</div>
                <div style={{ fontSize: 14, lineHeight: 1.7, color: text ? '#111' : '#999', fontStyle: text ? 'normal' : 'italic' }}>{text || 'Not recorded'}</div>
              </div>
            ))}

            {/* Charges — hidden for technicians */}
            {!isTech && (
              <div style={{ background: '#f8f8f8', borderRadius: 10, padding: '16px 20px', marginTop: 16 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 16 }}>
                  <div>
                    <div style={{ fontSize: 11, color: '#888', textTransform: 'uppercase', fontWeight: 700 }}>Labor</div>
                    <div style={{ fontSize: 13 }}>{selected.laborHours} hrs × {formatMoney(selected.laborRate, selected.currency)}</div>
                    <div style={{ fontWeight: 700, fontSize: 16 }}>{formatMoney(selected.laborHours * selected.laborRate, selected.currency)}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: '#888', textTransform: 'uppercase', fontWeight: 700 }}>Parts</div>
                    <div style={{ fontWeight: 700, fontSize: 16 }}>{formatMoney(selected.partsTotal, selected.currency)}</div>
                  </div>
                  <div style={{ borderLeft: '3px solid #cc0000', paddingLeft: 16 }}>
                    <div style={{ fontSize: 11, color: '#888', textTransform: 'uppercase', fontWeight: 700 }}>Total</div>
                    <div style={{ fontWeight: 900, fontSize: 22, color: '#cc0000' }}>{formatMoney(calcROTotal(selected), selected.currency)}</div>
                  </div>
                </div>
                {/* Total in LAK — D1 shops only, once the rate is known */}
                {(() => {
                  const lakGroups = roLakGroups(selected);
                  if (!isD1Shop || !needsLakTotal(lakGroups)) return null;
                  const lakTotal = combinedLakTotal(lakGroups, lakEffectiveRateFor).total;
                  if (lakTotal === null) return null;
                  return (
                    <div style={{ marginTop: 12, padding: '8px 12px', background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                        <span style={{ fontSize: 12, color: '#92400e', fontWeight: 700 }}>≈ Total in LAK / ລວມທັງໝົດເປັນເງິນກີບ</span>
                        <span data-testid="lak-print-equivalent" style={{ fontSize: 16, fontWeight: 800, color: '#b45309' }}>{formatLak(lakTotal)}</span>
                      </div>
                      <div style={{ fontSize: 11, color: '#92400e', marginTop: 2 }}>{lakRatesLabel(lakGroups, lakEffectiveRateFor)}</div>
                    </div>
                  );
                })()}
              </div>
            )}

            {selected.notes && (
              <div style={{ marginTop: 20, paddingTop: 16, borderTop: '1px solid #eee' }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#888', textTransform: 'uppercase', marginBottom: 6 }}>Notes</div>
                <p style={{ fontSize: 13, color: '#555', margin: 0 }}>{selected.notes}</p>
              </div>
            )}

            <div style={{ marginTop: 32, textAlign: 'center', fontSize: 11, color: '#aaa', borderTop: '1px solid #eee', paddingTop: 14 }}>
              {shopSettings?.companyName || 'RedlineD1'}{shopSettings?.phone ? ` · ${shopSettings.phone}` : ''}{shopSettings?.email ? ` · ${shopSettings.email}` : ''}
            </div>
          </div>
        </div>
      )}

      {/* ── Mandatory QA Modal ── */}
      {qaTarget && (
        <div onClick={e => { if (e.target === e.currentTarget) setQaTarget(null); }} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.82)', zIndex: 2000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '32px 20px', overflowY: 'auto' }}>
          <div style={{ background: 'var(--surface)', borderRadius: 16, width: '100%', maxWidth: 760, position: 'relative', boxShadow: '0 32px 100px rgba(0,0,0,0.6)', border: '2px solid #f59e0b' }}>
            {/* Modal Header */}
            <div style={{ background: 'linear-gradient(135deg, #f59e0b, #d97706)', color: '#fff', padding: '20px 28px', borderRadius: '14px 14px 0 0', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <div style={{ fontSize: 18, fontWeight: 800 }}>🔍 QA Inspection — {qaTarget.roNumber}</div>
                <div style={{ fontSize: 13, opacity: 0.9, marginTop: 3 }}>Complete all checks before the vehicle is returned to the customer</div>
              </div>
              <button onClick={() => setQaTarget(null)} style={{ background: 'rgba(255,255,255,0.2)', border: 'none', borderRadius: 8, color: '#fff', fontSize: 18, cursor: 'pointer', padding: '4px 10px', lineHeight: 1 }}>✕</button>
            </div>

            <div style={{ padding: '20px 28px' }}>
              {/* RO Summary */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 18 }}>
                <div style={{ background: 'var(--surface-soft)', borderRadius: 9, padding: '10px 14px' }}>
                  <div className="section-label" style={{ marginBottom: 4 }}>Customer · Vehicle</div>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{qaTarget.customerName}</div>
                  <div style={{ fontSize: 13, color: 'var(--muted)' }}>{qaTarget.vehicle || '—'}</div>
                </div>
                <div style={{ background: 'var(--surface-soft)', borderRadius: 9, padding: '10px 14px' }}>
                  <div className="section-label" style={{ marginBottom: 4 }}>Technician · Job Card</div>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{qaTarget.technician || '—'}</div>
                  {qaTarget.jobCardId && <div style={{ fontSize: 11, color: '#2196f3' }}>🔗 {qaTarget.jobCardId}</div>}
                </div>
              </div>

              {/* 3C Quick View */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginBottom: 18 }}>
                {[
                  { emoji: '🔴', label: 'Concern', text: qaTarget.concern, bg: 'rgba(244,67,54,0.06)', border: 'rgba(244,67,54,0.2)' },
                  { emoji: '🟡', label: 'Cause', text: qaTarget.cause, bg: 'rgba(255,152,0,0.06)', border: 'rgba(255,152,0,0.2)' },
                  { emoji: '🟢', label: 'Correction', text: qaTarget.correction, bg: 'rgba(76,175,80,0.06)', border: 'rgba(76,175,80,0.2)' },
                ].map(({ emoji, label, text, bg, border }) => (
                  <div key={label} style={{ background: bg, border: `1px solid ${border}`, borderRadius: 8, padding: '9px 14px', fontSize: 13 }}>
                    <span style={{ fontWeight: 700 }}>{emoji} {label}: </span>
                    {text || <em style={{ color: 'var(--muted)' }}>Not recorded</em>}
                  </div>
                ))}
              </div>

              {/* The actual QA checklist + sign-off */}
              <QAPanel
                ro={qaTarget}
                onApprove={async (checklist, miscItems, advisorName, notes) => {
                  await handleQAApprove(qaTarget, checklist, miscItems, advisorName, notes);
                  setQaTarget(null);
                }}
                onSendBack={async (advisorName, notes) => {
                  await handleQASendBack(qaTarget, advisorName, notes);
                  setQaTarget(null);
                }}
              />
            </div>
          </div>
        </div>
      )}

      {photoRO && (
        <PhotoGalleryModal
          title={photoRO.roNumber}
          subtitle={`${photoRO.vehicle} · ${photoRO.customerName}`}
          fetchImages={() => fetchEntityImages('repair_order', photoRO.id)}
          uploadImage={(file, label) => uploadEntityImage('repair_order', photoRO.id, file, label)}
          deleteImage={deleteEntityImage}
          saveOrder={(ids) => saveEntityImageOrder('repair_order', photoRO.id, ids)}
          onClose={() => setPhotoRO(null)}
        />
      )}

      {/* ── RO Form Modal ── */}
      {showForm && (
        <div onClick={e => { if (e.target === e.currentTarget) setShowForm(false); }} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)', zIndex: 1500, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '32px 20px', overflowY: 'auto' }}>
          <form onSubmit={handleSave} style={{ background: 'var(--surface)', borderRadius: 16, width: '100%', maxWidth: 860, position: 'relative', boxShadow: '0 32px 100px rgba(0,0,0,0.5)', border: '1px solid var(--line)', marginBottom: 32 }}>
            {/* Modal header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '20px 28px', borderBottom: '1px solid var(--line)', background: 'var(--surface-soft)', borderRadius: '16px 16px 0 0' }}>
              <div>
                <div style={{ fontSize: 17, fontWeight: 800 }}>{editingId ? `✏️ Edit ${form.roNumber}` : '+ New Repair Order'}</div>
                {editingId && <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>{form.customerName}{form.vehicle ? ` · ${form.vehicle}` : ''}</div>}
              </div>
              <button type="button" onClick={() => { setShowForm(false); setEditingId(null); }} style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, color: 'var(--text)', fontSize: 18, cursor: 'pointer', padding: '4px 12px', lineHeight: 1 }}>✕</button>
            </div>

            <div style={{ padding: '24px 28px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 14 }}>
                <div className="login-field">
                  <label>RO Number</label>
                  <input value={form.roNumber} onChange={e => setForm(f => ({ ...f, roNumber: e.target.value }))} required readOnly={!!editingId} style={editingId ? { opacity: 0.6 } : {}} />
                </div>
                <div className="login-field">
                  <label>Status</label>
                  <select value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))}
                    style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)' }}>
                    {isTech
                      ? ['Open', 'In Progress', 'Pending Parts'].map(s => <option key={s} value={s}>{statusLabel(s)}</option>)
                      : RO_STATUSES.filter(s => s !== 'Complete' && s !== 'Closed').map(s => <option key={s} value={s}>{statusLabel(s)}</option>)
                    }
                    {(form.status === 'Complete' || form.status === 'Closed') && <option value={form.status}>{statusLabel(form.status)}</option>}
                  </select>
                </div>
                <div className="login-field" style={{ gridColumn: '1 / -1', position: 'relative' }}>
                  <label>Customer</label>
                  <input
                    value={customerOpen ? customerQuery : form.customerName}
                    onChange={e => { setCustomerQuery(e.target.value); setCustomerOpen(true); }}
                    onFocus={() => { setCustomerQuery(''); setCustomerOpen(true); }}
                    onBlur={() => setTimeout(() => setCustomerOpen(false), 150)}
                    placeholder="Search customers by name…"
                    autoComplete="off"
                    required
                    style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)', width: '100%', boxSizing: 'border-box' }}
                  />
                  {customerOpen && (() => {
                    const q = customerQuery.toLowerCase();
                    const matches = customers.filter(c => c.name.toLowerCase().includes(q));
                    const trimmed = customerQuery.trim();
                    const exact = customers.some(c => c.name.toLowerCase() === trimmed.toLowerCase());
                    return (
                      <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 300, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.18)', maxHeight: 280, overflowY: 'auto', marginTop: 2 }}>
                        {matches.map(c => (
                          <div
                            key={c.id}
                            onMouseDown={() => {
                              const cvs = allVehicles.filter(v => v.customerId === c.id);
                              // Auto-select first vehicle whenever the customer has any vehicles
                              const autoVehicle = cvs.length > 0 ? cvs[0].label : '';
                              setForm(f => ({ ...f, customerId: c.id, customerName: c.name, vehicle: autoVehicle }));
                              setCustomerQuery(''); setCustomerOpen(false);
                            }}
                            style={{ padding: '9px 14px', cursor: 'pointer', fontSize: 13, background: form.customerId === c.id ? 'rgba(204,0,0,0.07)' : 'transparent' }}
                            onMouseEnter={e => (e.currentTarget.style.background = 'rgba(204,0,0,0.07)')}
                            onMouseLeave={e => (e.currentTarget.style.background = form.customerId === c.id ? 'rgba(204,0,0,0.07)' : 'transparent')}
                          >
                            {c.name}
                          </div>
                        ))}
                        {matches.length === 0 && !trimmed && (
                          <div style={{ padding: '9px 14px', fontSize: 13, color: 'var(--muted)' }}>No customers yet.</div>
                        )}
                        {trimmed && !exact && (
                          <div
                            onMouseDown={() => handleAddCustomer(trimmed)}
                            style={{ padding: '9px 14px', cursor: 'pointer', fontSize: 13, fontWeight: 600, color: 'var(--accent)', borderTop: matches.length > 0 ? '1px solid var(--line)' : 'none' }}
                            onMouseEnter={e => (e.currentTarget.style.background = 'rgba(204,0,0,0.07)')}
                            onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                          >
                            {addingCustomer ? 'Adding…' : `+ Add "${trimmed}" as new customer`}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
                <div className="login-field" style={{ position: 'relative' }}>
                  <label>Vehicle</label>
                  <input
                    value={vehicleOpen ? vehicleQuery : form.vehicle}
                    onChange={e => { setVehicleQuery(e.target.value); setVehicleOpen(true); }}
                    onFocus={() => { if (!form.customerId) return; setVehicleQuery(''); setVehicleOpen(true); }}
                    onBlur={() => setTimeout(() => setVehicleOpen(false), 150)}
                    placeholder={form.customerId ? 'Search or add a vehicle…' : 'Select a customer first'}
                    autoComplete="off"
                    disabled={!form.customerId}
                    style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)', width: '100%', boxSizing: 'border-box', opacity: form.customerId ? 1 : 0.6, cursor: form.customerId ? 'text' : 'not-allowed' }}
                  />
                  {vehicleOpen && form.customerId && (() => {
                    const cvs = allVehicles.filter(v => v.customerId === form.customerId);
                    const q = vehicleQuery.toLowerCase();
                    const matches = cvs.filter(v => v.label.toLowerCase().includes(q));
                    const trimmed = vehicleQuery.trim();
                    const exact = cvs.some(v => v.label.toLowerCase() === trimmed.toLowerCase());
                    return (
                      <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 300, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.18)', maxHeight: 240, overflowY: 'auto', marginTop: 2 }}>
                        {matches.map(v => (
                          <div
                            key={v.id}
                            // Carries the vehicle's own details and its owner
                            // across, filling only what is still blank.
                            onMouseDown={() => { setForm(f => fillBlanks({ ...f, vehicle: v.label }, vehicleAutofill(v, customers))); setVehicleQuery(''); setVehicleOpen(false); }}
                            style={{ padding: '9px 14px', cursor: 'pointer', fontSize: 13, background: form.vehicle === v.label ? 'rgba(204,0,0,0.07)' : 'transparent' }}
                            onMouseEnter={e => (e.currentTarget.style.background = 'rgba(204,0,0,0.07)')}
                            onMouseLeave={e => (e.currentTarget.style.background = form.vehicle === v.label ? 'rgba(204,0,0,0.07)' : 'transparent')}
                          >
                            {v.label}
                          </div>
                        ))}
                        {matches.length === 0 && !trimmed && (
                          <div style={{ padding: '9px 14px', fontSize: 13, color: 'var(--muted)' }}>No vehicles on file for this customer.</div>
                        )}
                        {trimmed && !exact && (
                          <div
                            onMouseDown={() => handleAddVehicle(trimmed)}
                            style={{ padding: '9px 14px', cursor: 'pointer', fontSize: 13, fontWeight: 600, color: 'var(--accent)', borderTop: matches.length > 0 ? '1px solid var(--line)' : 'none' }}
                            onMouseEnter={e => (e.currentTarget.style.background = 'rgba(204,0,0,0.07)')}
                            onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                          >
                            {addingVehicle ? 'Adding…' : `+ Add "${trimmed}" as new vehicle`}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
                <div className="login-field">
                  <label>Job Card ID</label>
                  <input value={form.jobCardId} onChange={e => setForm(f => ({ ...f, jobCardId: e.target.value }))} placeholder="JC-001" />
                </div>
                <div className="login-field" style={{ gridColumn: '1 / -1' }}>
                  <label>
                    Technician
                    {form.technician && <span style={{ fontWeight: 400, color: 'var(--muted)', fontSize: 11, marginLeft: 6 }}>({form.technician.split(',').filter(Boolean).length} selected)</span>}
                  </label>
                  {technicians.length > 0 ? (
                    <div style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {uniqueTechsByPerson(technicians).map(t => {
                        const isSel = form.technician.split(',').map(s => s.trim()).filter(Boolean).includes(t.name);
                        return (
                          <label key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 13, padding: '4px 10px', borderRadius: 6, background: isSel ? 'rgba(204,0,0,0.08)' : 'transparent', border: isSel ? '1px solid rgba(204,0,0,0.3)' : '1px solid transparent', userSelect: 'none' }}>
                            <input type="checkbox" checked={isSel} onChange={() => {
                              const cur = form.technician.split(',').map(s => s.trim()).filter(Boolean);
                              const next = isSel ? cur.filter(n => n !== t.name) : [...cur, t.name];
                              setForm(f => ({ ...f, technician: next.join(', ') }));
                            }} style={{ accentColor: 'var(--accent)' }} />
                            {t.name} <span style={{ color: 'var(--muted)', fontSize: 11 }}>({t.role})</span>
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <input value={form.technician} onChange={e => setForm(f => ({ ...f, technician: e.target.value }))} placeholder="Technician name" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)', width: '100%' }} />
                  )}
                </div>
              </div>

              {/* 3C Fields */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12, marginBottom: 14 }}>
                <div className="login-field">
                  <label>🔴 Concern (Customer Complaint)</label>
                  <textarea value={form.concern} onChange={e => setForm(f => ({ ...f, concern: e.target.value }))} rows={4} placeholder="What the customer reports…" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, width: '100%', resize: 'vertical', boxSizing: 'border-box' }} />
                </div>
                <div className="login-field">
                  <label>🟡 Cause (Technician Finding)</label>
                  <textarea value={form.cause} onChange={e => setForm(f => ({ ...f, cause: e.target.value }))} rows={4} placeholder="Root cause found…" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, width: '100%', resize: 'vertical', boxSizing: 'border-box' }} />
                </div>
                <div className="login-field">
                  <label>🟢 Correction (Work Performed)</label>
                  <textarea value={form.correction} onChange={e => setForm(f => ({ ...f, correction: e.target.value }))} rows={4} placeholder="Work performed to correct…" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, width: '100%', resize: 'vertical', boxSizing: 'border-box' }} />
                </div>
              </div>

              {/* Work Completed — structured line items for logged labor/service */}
              <div style={{ marginBottom: 14 }}>
                <div className="section-label" style={{ marginBottom: 8 }}>Work Completed</div>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--line)' }}>
                      {['Description', 'Type', 'Qty / Hrs', 'Rate', 'Total', ''].map(h => (
                        <th key={h} style={{ textAlign: 'left', padding: '4px 6px', fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {form.formWorkLines.map((w, i) => (
                      <tr key={i}>
                        <td style={{ padding: '4px 6px' }}>
                          <input value={w.description} onChange={e => setForm(f => { const wl = [...f.formWorkLines]; wl[i] = { ...wl[i], description: e.target.value }; return { ...f, formWorkLines: wl }; })} placeholder="Work performed…" style={{ width: '100%', border: '1px solid var(--line)', borderRadius: 6, padding: '6px 8px', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }} />
                        </td>
                        <td style={{ padding: '4px 6px', width: 120 }}>
                          <select value={w.type} onChange={e => setForm(f => { const wl = [...f.formWorkLines]; wl[i] = { ...wl[i], type: e.target.value }; return { ...f, formWorkLines: wl }; })} style={{ width: '100%', border: '1px solid var(--line)', borderRadius: 6, padding: '6px 8px', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }}>
                            {WORK_LINE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                          </select>
                        </td>
                        <td style={{ padding: '4px 6px', width: 80 }}>
                          <input type="number" value={w.qty} min="0.25" step="0.25"
                            onFocus={e => e.target.select()}
                            onChange={e => setForm(f => { const wl = [...f.formWorkLines]; wl[i] = { ...wl[i], qty: e.target.value }; return { ...f, formWorkLines: wl }; })}
                            style={{ width: '100%', border: '1px solid var(--line)', borderRadius: 6, padding: '6px 8px', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }} />
                        </td>
                        <td style={{ padding: '4px 6px', width: 130 }}>
                          <input type="text" inputMode="decimal" value={w.rate}
                            onFocus={e => e.target.select()}
                            onChange={e => { const v = e.target.value.replace(/[^0-9.]/g, ''); setForm(f => { const wl = [...f.formWorkLines]; wl[i] = { ...wl[i], rate: v }; return { ...f, formWorkLines: wl }; }); }}
                            placeholder="0"
                            style={{ width: '100%', border: '1px solid var(--line)', borderRadius: 6, padding: '6px 8px', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }} />
                        </td>
                        <td style={{ padding: '4px 6px', width: 110, fontWeight: 600, textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {formatMoney((Number(w.qty) || 0) * (Number(w.rate) || 0), form.currency)}
                        </td>
                        <td style={{ padding: '4px 6px', width: 36 }}>
                          <button type="button" onClick={() => setForm(f => ({ ...f, formWorkLines: f.formWorkLines.filter((_, idx) => idx !== i) }))} style={{ background: 'none', border: 'none', color: 'var(--danger)', cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: '2px 6px' }}>✕</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 8 }}>
                  <button type="button" onClick={() => setForm(f => ({ ...f, formWorkLines: [...f.formWorkLines, { ...EMPTY_WORK_LINE }] }))} style={{ background: 'none', border: '1px dashed var(--line)', borderRadius: 7, padding: '5px 14px', cursor: 'pointer', color: 'var(--accent)', fontSize: 13, fontWeight: 600 }}>+ Add Line</button>
                  {form.formWorkLines.some(w => w.description.trim()) && (
                    <span style={{ fontSize: 13, color: 'var(--muted)' }}>
                      Work subtotal: <strong>{formatMoney(form.formWorkLines.reduce((s, w) => s + (Number(w.qty) || 0) * (Number(w.rate) || 0), 0), form.currency)}</strong>
                    </span>
                  )}
                </div>
              </div>

              {/* Parts to Install — currency picker sits here so it's clear it affects all amounts */}
              <div style={{ marginBottom: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <div className="section-label" style={{ marginBottom: 0 }}>Parts to Install</div>
                  {/* Currency picker inline */}
                  <div style={{ position: 'relative', width: 220 }}>
                    <input
                      value={currencyOpen ? currencyQuery : (() => { const c = CURRENCIES.find(c => c.code === form.currency); return c ? `${c.code} — ${c.symbol} ${c.name}` : form.currency; })()}
                      onChange={e => { setCurrencyQuery(e.target.value); setCurrencyOpen(true); }}
                      onFocus={() => { setCurrencyQuery(''); setCurrencyOpen(true); }}
                      onBlur={() => setTimeout(() => setCurrencyOpen(false), 150)}
                      placeholder="Currency…"
                      style={{ border: '1px solid var(--line)', borderRadius: 7, padding: '5px 10px', background: 'var(--surface)', color: 'var(--text)', width: '100%', boxSizing: 'border-box', fontSize: 13 }}
                      autoComplete="off"
                    />
                    {currencyOpen && (() => {
                      const q = currencyQuery.toLowerCase();
                      const matches = CURRENCIES.filter(c =>
                        c.code.toLowerCase().includes(q) ||
                        c.name.toLowerCase().includes(q) ||
                        c.symbol.toLowerCase().includes(q)
                      );
                      return matches.length > 0 ? (
                        <div style={{ position: 'absolute', top: '100%', right: 0, zIndex: 300, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.18)', maxHeight: 220, overflowY: 'auto', marginTop: 2, minWidth: 260 }}>
                          {matches.map(c => (
                            <div
                              key={c.code}
                              onMouseDown={() => { setForm(f => ({ ...f, currency: c.code })); setCurrencyQuery(''); setCurrencyOpen(false); }}
                              style={{ padding: '9px 14px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, background: form.currency === c.code ? 'rgba(204,0,0,0.07)' : 'transparent' }}
                              onMouseEnter={e => (e.currentTarget.style.background = 'rgba(204,0,0,0.07)')}
                              onMouseLeave={e => (e.currentTarget.style.background = form.currency === c.code ? 'rgba(204,0,0,0.07)' : 'transparent')}
                            >
                              <span style={{ fontWeight: 700, minWidth: 44, color: 'var(--accent)' }}>{c.code}</span>
                              <span style={{ color: 'var(--muted)', fontSize: 12, flex: 1 }}>{c.name}</span>
                              <span style={{ fontWeight: 600, fontSize: 15 }}>{c.symbol}</span>
                            </div>
                          ))}
                        </div>
                      ) : null;
                    })()}
                  </div>
                </div>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--line)' }}>
                      {['Description', 'Part #', 'Qty', 'Unit Cost', 'Total', ''].map(h => (
                        <th key={h} style={{ textAlign: 'left', padding: '4px 6px', fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {form.formParts.map((p, i) => (
                      <tr key={i}>
                        <td style={{ padding: '4px 6px' }}>
                          <input value={p.description} onChange={e => setForm(f => { const fp = [...f.formParts]; fp[i] = { ...fp[i], description: e.target.value }; return { ...f, formParts: fp }; })} placeholder="Part name / description" style={{ width: '100%', border: '1px solid var(--line)', borderRadius: 6, padding: '6px 8px', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }} />
                        </td>
                        <td style={{ padding: '4px 6px' }}>
                          <input value={p.partNumber} onChange={e => setForm(f => { const fp = [...f.formParts]; fp[i] = { ...fp[i], partNumber: e.target.value }; return { ...f, formParts: fp }; })} placeholder="SKU / Part #" style={{ width: '100%', border: '1px solid var(--line)', borderRadius: 6, padding: '6px 8px', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }} />
                        </td>
                        <td style={{ padding: '4px 6px', width: 70 }}>
                          <input type="number" value={p.qty} min="1"
                            onFocus={e => e.target.select()}
                            onChange={e => setForm(f => { const fp = [...f.formParts]; fp[i] = { ...fp[i], qty: e.target.value }; return { ...f, formParts: fp }; })}
                            style={{ width: '100%', border: '1px solid var(--line)', borderRadius: 6, padding: '6px 8px', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }} />
                        </td>
                        <td style={{ padding: '4px 6px', width: 130 }}>
                          <input type="text" inputMode="decimal" value={p.unitCost}
                            onFocus={e => e.target.select()}
                            onChange={e => { const v = e.target.value.replace(/[^0-9.]/g, ''); setForm(f => { const fp = [...f.formParts]; fp[i] = { ...fp[i], unitCost: v }; return { ...f, formParts: fp }; }); }}
                            placeholder="0"
                            style={{ width: '100%', border: '1px solid var(--line)', borderRadius: 6, padding: '6px 8px', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }} />
                        </td>
                        <td style={{ padding: '4px 6px', width: 110, fontWeight: 600, textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {formatMoney((Number(p.qty) || 0) * (Number(p.unitCost) || 0), form.currency)}
                        </td>
                        <td style={{ padding: '4px 6px', width: 36 }}>
                          <button type="button" onClick={() => setForm(f => ({ ...f, formParts: f.formParts.filter((_, idx) => idx !== i) }))} style={{ background: 'none', border: 'none', color: 'var(--danger)', cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: '2px 6px' }}>✕</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 8 }}>
                  <button type="button" onClick={() => setForm(f => ({ ...f, formParts: [...f.formParts, { ...EMPTY_PART }] }))} style={{ background: 'none', border: '1px dashed var(--line)', borderRadius: 7, padding: '5px 14px', cursor: 'pointer', color: 'var(--accent)', fontSize: 13, fontWeight: 600 }}>+ Add Part</button>
                  {form.formParts.some(p => p.description.trim()) && (
                    <span style={{ fontSize: 13, color: 'var(--muted)' }}>
                      Parts subtotal: <strong>{formatMoney(form.formParts.reduce((s, p) => s + (Number(p.qty) || 0) * (Number(p.unitCost) || 0), 0), form.currency)}</strong>
                    </span>
                  )}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12, marginBottom: 14 }}>
                <div className="login-field">
                  <label>Labor Hours</label>
                  <input type="number" value={form.laborHours} onChange={e => setForm(f => ({ ...f, laborHours: Number(e.target.value) }))} min="0" step="0.5" />
                </div>
                <div className="login-field">
                  <label>Labor Rate ({CURRENCIES.find(c => c.code === form.currency)?.symbol ?? form.currency}/hr)</label>
                  <input type="number" value={form.laborRate} onChange={e => setForm(f => ({ ...f, laborRate: Number(e.target.value) }))} min="0" step="5" />
                </div>
                <div className="login-field">
                  <label>Parts Total ({form.currency})</label>
                  <input type="number" value={form.partsTotal} readOnly style={{ opacity: 0.6 }} />
                </div>
              </div>

              <div className="login-field" style={{ marginBottom: 20 }}>
                <label>Internal Notes</label>
                <textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} rows={3} placeholder="Internal notes, parts ordered, warranty info…" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, width: '100%', resize: 'vertical', boxSizing: 'border-box' }} />
              </div>

              {error && <p style={{ color: 'var(--danger)', marginBottom: 12, fontSize: 13 }}>{error}</p>}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, borderTop: '1px solid var(--line)', paddingTop: 16 }}>
                <button type="button" className="btn" onClick={() => { setShowForm(false); setEditingId(null); setError(''); }}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={saving} style={{ minWidth: 130 }}>{saving ? 'Saving…' : editingId ? 'Save Changes' : 'Create RO'}</button>
              </div>
            </div>
          </form>
        </div>
      )}

      {wizardRO && (
        <RepairCaseWizard
          ro={wizardRO}
          onClose={() => setWizardRO(null)}
          onCreated={(rc: RepairCase) => {
            notify(`Repair Intelligence case created for ${wizardRO.roNumber}.`);
            setWizardRO(null);
          }}
        />
      )}

      {/* ── Parts Pull Modal ── */}
      {pullModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
          <div style={{ background: 'var(--card)', borderRadius: 14, width: '100%', maxWidth: 680, maxHeight: '85vh', display: 'flex', flexDirection: 'column', boxShadow: '0 12px 60px rgba(0,0,0,0.4)' }}>

            {/* Header */}
            <div style={{ padding: '20px 24px 16px', borderBottom: '1px solid var(--line)' }}>
              <div style={{ fontSize: 17, fontWeight: 800 }}>
                {pullModal.target === 'invoice' ? '⚡ Create Invoice' : '📋 Create Estimate'} — Select Parts
              </div>
              <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>
                {pullModal.ro.roNumber} · {pullModal.ro.vehicle} · {pullModal.ro.customerName}
              </div>
            </div>

            {/* Body */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '16px 24px' }}>
              {pullModal.loading ? (
                <div style={{ textAlign: 'center', padding: 40, color: 'var(--muted)', fontSize: 14 }}>Loading parts…</div>
              ) : (
                <>
                  {/* Duplicate warning */}
                  {pullModal.lines.some(l => l.isDuplicate) && (
                    <div style={{ background: '#fff8e1', border: '1px solid #fdd835', borderRadius: 8, padding: '10px 14px', marginBottom: 14, fontSize: 12, color: '#7c6800', display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                      <span style={{ fontSize: 16 }}>⚠️</span>
                      <span><strong>Duplicate parts detected</strong> — highlighted rows appear in more than one source. Duplicates are unchecked by default. Review carefully before including them.</span>
                    </div>
                  )}

                  {/* Labor line (always included, not selectable) */}
                  <div className="section-label" style={{ marginBottom: 8 }}>Labor (always included)</div>
                  <div style={{ background: 'var(--surface-soft)', border: '1px solid var(--line)', borderRadius: 8, padding: '10px 14px', marginBottom: 16, fontSize: 13 }}>
                    <div style={{ fontWeight: 600 }}>Labor — {pullModal.ro.correction || pullModal.ro.concern || 'Repair'}</div>
                    <div style={{ color: 'var(--muted)', fontSize: 12, marginTop: 2 }}>
                      {pullModal.ro.laborHours || 0} hr(s) × {formatMoney(pullModal.ro.laborRate || 0, pullModal.ro.currency)}
                      <span style={{ marginLeft: 8, fontWeight: 700, color: 'var(--fg)' }}>= {formatMoney((pullModal.ro.laborHours || 0) * (pullModal.ro.laborRate || 0), pullModal.ro.currency)}</span>
                    </div>
                  </div>

                  {pullModal.lines.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--muted)', fontSize: 13 }}>
                      No parts found for this customer/vehicle across RO, Parts Orders, or Quotations.
                    </div>
                  ) : (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                        <div className="section-label" style={{ marginBottom: 0 }}>Parts ({pullModal.lines.length})</div>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button onClick={() => setPullModal(m => m ? { ...m, selected: new Set(m.lines.map(l => l.id)) } : null)} style={{ fontSize: 11, color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600 }}>Select all</button>
                          <button onClick={() => setPullModal(m => m ? { ...m, selected: new Set() } : null)} style={{ fontSize: 11, color: 'var(--muted)', background: 'none', border: 'none', cursor: 'pointer' }}>Clear all</button>
                        </div>
                      </div>

                      {/* Group by source */}
                      {(['ro', 'order', 'quotation'] as const).map(src => {
                        const srcLines = pullModal.lines.filter(l => l.source === src);
                        if (srcLines.length === 0) return null;
                        const srcLabel = src === 'ro' ? 'RO Inline Parts' : src === 'order' ? 'Parts Orders' : 'Parts Quotations';
                        const srcColor = src === 'ro' ? '#6366f1' : src === 'order' ? '#0284c7' : '#059669';
                        return (
                          <div key={src} style={{ marginBottom: 16 }}>
                            <div style={{ fontSize: 11, fontWeight: 700, color: srcColor, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6, padding: '4px 0', borderBottom: `2px solid ${srcColor}33` }}>{srcLabel}</div>
                            {srcLines.map(line => {
                              const isChecked = pullModal.selected.has(line.id);
                              return (
                                <label key={line.id} style={{
                                  display: 'flex', alignItems: 'flex-start', gap: 10, padding: '9px 12px', marginBottom: 4,
                                  borderRadius: 8, cursor: 'pointer',
                                  background: line.isDuplicate ? 'rgba(251,191,36,0.08)' : isChecked ? 'var(--surface-soft)' : 'transparent',
                                  border: line.isDuplicate ? '1px solid rgba(251,191,36,0.5)' : '1px solid var(--line)',
                                  opacity: isChecked ? 1 : 0.6,
                                }}>
                                  <input type="checkbox" checked={isChecked} style={{ marginTop: 2, flexShrink: 0 }}
                                    onChange={e => setPullModal(m => {
                                      if (!m) return null;
                                      const s = new Set(m.selected);
                                      e.target.checked ? s.add(line.id) : s.delete(line.id);
                                      return { ...m, selected: s };
                                    })} />
                                  <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                                      <span style={{ fontWeight: 600, fontSize: 13 }}>{line.description || '—'}</span>
                                      {line.partNumber && <span style={{ fontSize: 11, color: 'var(--muted)', background: 'var(--bg)', padding: '1px 6px', borderRadius: 4, fontFamily: 'monospace' }}>{line.partNumber}</span>}
                                      {line.isDuplicate && <span style={{ fontSize: 10, fontWeight: 700, background: '#fdd835', color: '#7c6800', padding: '1px 6px', borderRadius: 4 }}>DUPLICATE</span>}
                                    </div>
                                    <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 3 }}>
                                      Qty {line.qty} × {formatMoney(line.unitCost, line.currency)}
                                      <span style={{ marginLeft: 8, fontWeight: 700, color: 'var(--fg)' }}>{formatMoney(line.qty * line.unitCost, line.currency)}</span>
                                    </div>
                                  </div>
                                </label>
                              );
                            })}
                          </div>
                        );
                      })}
                    </>
                  )}
                </>
              )}
            </div>

            {/* Footer */}
            <div style={{ padding: '14px 24px', borderTop: '1px solid var(--line)', display: 'flex', gap: 10, justifyContent: 'space-between', alignItems: 'center', background: 'var(--surface-soft)', borderRadius: '0 0 14px 14px' }}>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                {pullModal.selected.size} part line{pullModal.selected.size !== 1 ? 's' : ''} selected
                {pullModal.lines.some(l => l.isDuplicate) && <span style={{ color: '#d97706', marginLeft: 8 }}>· {pullModal.lines.filter(l => l.isDuplicate).length} duplicate(s) flagged</span>}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => setPullModal(null)} style={{ padding: '8px 18px', borderRadius: 8, border: '1px solid var(--line)', background: 'transparent', color: 'var(--fg)', cursor: 'pointer', fontSize: 13 }}>Cancel</button>
                <button
                  disabled={pullModal.loading || pullModal.creating}
                  onClick={handlePullCreate}
                  onMouseEnter={e => { if (!pullModal.loading && !pullModal.creating) { e.currentTarget.style.background = 'var(--accent)'; e.currentTarget.style.color = '#fff'; } }}
                  onMouseLeave={e => { if (!pullModal.loading && !pullModal.creating) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--accent)'; } }}
                  style={{ padding: '8px 20px', borderRadius: 999, border: '2px solid var(--accent)', background: 'transparent', color: 'var(--accent)', cursor: 'pointer', fontSize: 13, fontWeight: 700, opacity: pullModal.loading || pullModal.creating ? 0.6 : 1, transition: 'background .15s, color .15s' }}>
                  {pullModal.creating ? 'Creating…' : pullModal.target === 'invoice' ? '⚡ Create Invoice' : '📋 Create Estimate'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
