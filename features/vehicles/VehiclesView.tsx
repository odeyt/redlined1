'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { VehicleIntelligenceErrorBoundary } from '@/features/vehicle-intelligence/VehicleIntelligenceErrorBoundary';

// Loaded only when both flags are ON — keeps bundle impact zero when disabled
const VehicleIntelligencePanel = dynamic(
  () => import('@/features/vehicle-intelligence/VehicleIntelligencePanel').then(m => ({ default: m.VehicleIntelligencePanel })),
  { ssr: false, loading: () => null },
);
import { Panel } from '@/components/Panel';
import { Badge } from '@/components/Badge';
import { StorageImage } from '@/components/StorageImage';
import { StorageLink } from '@/components/StorageLink';
import { fetchVehicles, saveVehicle, updateVehicle, updateVehicleServiceRecord, deleteVehicle, transferVehicle } from '@/services/vehicleService';
import { parseFreeTierLimitError, freeTierLimitMessage } from '@/lib/freeTierLimit';
import { useShop } from '@/lib/useShop';
import { getShopId } from '@/lib/shopStore';
import { newDocumentCurrency } from '@/lib/d1Shops';
import { useCapabilities } from '@/lib/auth/useCapabilities';
import { useMoneyAccess } from '@/lib/auth/useMoneyAccess';
import type { VehicleRecord } from '@/services/vehicleService';
import { fetchCustomers, saveCustomer } from '@/services/customerService';
import type { Customer } from '@/lib/types';
import { fetchVehicleImages, uploadVehicleImage, deleteVehicleImage, vehicleImageRef, type VehicleImage } from '@/services/vehicleImageService';
import { CameraCapture } from '@/components/camera/CameraCapture';
import { PhotoGalleryModal } from '@/components/PhotoGalleryModal';
import { VehicleQualityPanel } from '@/features/vehicles/VehicleQualityPanel';
import { VehicleDiagnosticsPanel } from '@/features/vehicles/VehicleDiagnosticsPanel';
import { applyEnrichedFieldsToForm, type AppliedField } from '@/lib/vehicles/enrichmentSync';
import { isCompletedStatus, matchesReportPeriod } from '@/lib/vehicles/reportMonth';
import {
  buildCompletedFilter, completedPeriod, describeCompleted, isBackwardsCompletedRange, COMPLETED_CUSTOM_RANGE,
} from '@/lib/vehicles/completedPeriod';
import { jobsByVehicle, unlinkedJobs, unlinkedByVehicle, describeUnlinked, effectiveStatus, latestCompletion, type CompletedJob } from '@/lib/vehicles/completedWork';
import { fetchCompletedWork } from '@/services/completedWorkService';
import { fetchOpenWork } from '@/services/openWorkService';
import { liveStatus, liveTechnicians, openJobsByVehicle, kanbanMoveCheck, type OpenJob } from '@/lib/vehicles/liveStatus';
import {
  buildReceivedFilter, matchesReceived, isBackwardsRange, describeReceived, RECEIVED_CUSTOM_RANGE, todayIsoDate,
} from '@/lib/vehicles/receivedDate';
import { vehicleListCsv } from '@/lib/vehicles/vehicleListCsv';
import { useAppDispatch } from '@/lib/store';
import { fetchShopSettings } from '@/services/shopSettingsService';
import { fetchTechnicians, uniqueTechsByPerson, type Technician } from '@/services/technicianService';
import { getTechColor as _getTechColor } from '@/lib/techColors';
import { createInvoice, nextInvoiceNumber } from '@/services/invoiceService';
import { fetchRepairOrders, type RepairOrder } from '@/services/repairOrderService';
import { fetchJobCards, type JobCardFull } from '@/services/jobCardService';
import { fetchEstimates, type EstimateFull } from '@/services/estimateService';
import { fetchInvoices, type InvoiceFull } from '@/services/invoiceService';
import { fetchPartsEstimates, type PartsEstimate } from '@/services/partsEstimateService';
import { FilterPills } from '@/components/FilterPills';
import { useFeatureFlag } from '@/components/featureFlags/FeatureFlagProvider';
import { IntakePanel } from '@/features/intake/IntakePanel';
import { AddReminderButton } from '@/features/reminders/AddReminderButton';

type ViewMode = 'grid' | 'list' | 'service' | 'kanban';

const CAR_MODELS: Record<string, string[]> = {
  'Toyota':        ['Camry','Corolla','RAV4','Hilux','Land Cruiser','Prius','Yaris','4Runner','Tacoma','Tundra','Vios','Fortuner','Innova','Alphard','Vellfire'],
  'Honda':         ['Civic','Accord','CR-V','HR-V','Pilot','Jazz','City','Odyssey','Fit','Ridgeline','Passport'],
  'Ford':          ['F-150','F-250','Mustang','Explorer','Escape','Edge','Expedition','Ranger','Bronco','Focus','Fusion'],
  'BMW':           ['3 Series','5 Series','7 Series','X1','X3','X5','X6','X7','M3','M5','1 Series','2 Series','4 Series','6 Series','8 Series','i3','i4','iX'],
  'Mercedes-Benz': ['C-Class','E-Class','S-Class','GLC','GLE','GLS','A-Class','B-Class','CLA','GLA','GLB','AMG GT','G-Class','EQC','EQS'],
  'Audi':          ['A3','A4','A5','A6','A7','A8','Q3','Q5','Q7','Q8','TT','R8','e-tron'],
  'Volkswagen':    ['Golf','Jetta','Passat','Tiguan','Touareg','Polo','Arteon','ID.4','Atlas'],
  'Nissan':        ['Altima','Sentra','Maxima','Rogue','Murano','Pathfinder','Frontier','Titan','Leaf','370Z','GT-R','Navara'],
  'Hyundai':       ['Elantra','Sonata','Tucson','Santa Fe','Palisade','Kona','Ioniq','Veloster','Accent'],
  'Kia':           ['Optima','Sorento','Sportage','Telluride','Stinger','Soul','Forte','Carnival','EV6'],
  'Chevrolet':     ['Silverado','Colorado','Tahoe','Suburban','Traverse','Equinox','Blazer','Camaro','Corvette','Malibu','Spark'],
  'Jeep':          ['Wrangler','Cherokee','Grand Cherokee','Compass','Renegade','Gladiator'],
  'Subaru':        ['Outback','Forester','Crosstrek','Impreza','Legacy','Ascent','WRX','BRZ'],
  'Mazda':         ['Mazda3','Mazda6','CX-3','CX-5','CX-9','MX-5 Miata','CX-30','CX-50'],
  'Land Rover':    ['Defender','Discovery','Range Rover','Range Rover Sport','Range Rover Evoque','Range Rover Velar','Freelander'],
  'Porsche':       ['911','Cayenne','Macan','Panamera','Taycan','718 Boxster','718 Cayman'],
  'Lexus':         ['ES','IS','GS','LS','RX','NX','GX','LX','LC','UX','RC'],
  'Tesla':         ['Model 3','Model S','Model X','Model Y','Cybertruck'],
  'Mitsubishi':    ['Outlander','Eclipse Cross','ASX','Pajero','L200','Lancer','Galant'],
  'Suzuki':        ['Swift','Vitara','Jimny','Celerio','Baleno','S-Cross','Ignis'],
  'Isuzu':         ['D-Max','MU-X','Trooper'],
  'Volvo':         ['XC40','XC60','XC90','S60','S90','V60','V90','C40'],
  'Peugeot':       ['208','308','508','2008','3008','5008','407','207'],
  'Renault':       ['Clio','Megane','Kadjar','Duster','Koleos','Captur','Zoe'],
  'Fiat':          ['500','Panda','Tipo','500X','Doblo'],
};

type StatusFilter = 'All' | 'In Progress' | 'Completed' | 'Pending' | 'Pending Approval' | 'Archived' | 'Pending Parts' | 'Returned Job' | 'Active' | 'No open jobs';

const EMPTY_FORM = {
  customerId: '', vin: '', label: '', trim: '',
  engine: '', transmission: '', mileage: '', plate: '', status: 'Active', recommendation: '',
};

function techColor(name: string) {
  const c = _getTechColor(name);
  return { bg: c.bg, color: c.text, border: c.border };
}

function statusColor(status: string) {
  if (status === 'Completed') return { bg: '#dcfce7', color: '#166534', border: '#bbf7d0' };
  if (status === 'In Progress') return { bg: '#dbeafe', color: '#1e40af', border: '#bfdbfe' };
  if (status === 'Pending') return { bg: '#fef9c3', color: '#854d0e', border: '#fef08a' };
  if (status === 'Pending Approval') return { bg: '#fdf4ff', color: '#7e22ce', border: '#e9d5ff' };
  if (status === 'Archived') return { bg: '#f3f4f6', color: '#6b7280', border: '#d1d5db' };
  if (status === 'Pending Parts') return { bg: '#ffedd5', color: '#9a3412', border: '#fed7aa' };
  if (status === 'Returned Job') return { bg: '#fef3c7', color: '#b45309', border: '#fde68a' };
  if (status === 'Active') return { bg: '#f0fdf4', color: '#166534', border: '#bbf7d0' };
  if (status === 'No open jobs') return { bg: '#f8fafc', color: '#64748b', border: '#cbd5e1' };
  return { bg: 'var(--surface-soft)', color: 'var(--muted)', border: 'var(--line)' };
}

function StatusPill({ status }: { status: string }) {
  const c = statusColor(status);
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: c.bg, color: c.color, border: `1px solid ${c.border}`, borderRadius: 20, padding: '2px 10px', fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap' }}>
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: c.color, display: 'inline-block' }} />
      {status || 'Unknown'}
    </span>
  );
}

// ── View Toggle Button ───────────────────────────────────────────
function ViewBtn({ mode, current, icon, label, onClick }: { mode: ViewMode; current: ViewMode; icon: string; label: string; onClick: () => void }) {
  const active = mode === current;
  return (
    <button
      onClick={onClick}
      title={label}
      style={{
        display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px',
        background: active ? 'var(--accent, #cc0000)' : 'var(--surface-soft)',
        color: active ? '#fff' : 'var(--muted)',
        border: `1px solid ${active ? 'var(--accent, #cc0000)' : 'var(--line)'}`,
        borderRadius: 8, cursor: 'pointer', fontSize: 12, fontWeight: active ? 700 : 500,
        transition: 'all .15s',
      }}
    >
      <span style={{ fontSize: 14 }}>{icon}</span> {label}
    </button>
  );
}


// ── Service Record Card ──────────────────────────────────────────
function ServiceRecordCard({ v, techList, thumbUrl, onPhotos, enablePhotos }: {
  v: VehicleRecord; techList: string[]; thumbUrl?: string; onPhotos: () => void; enablePhotos: boolean;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <article style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
      {/* Top photo strip */}
      {enablePhotos && (
        <div onClick={onPhotos} style={{ height: 120, cursor: 'pointer', background: thumbUrl ? '#000' : 'var(--surface-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderBottom: '1px solid var(--line)', position: 'relative' }}>
          {thumbUrl
            ? <StorageImage url={thumbUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            : <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, color: 'var(--muted)' }}><span style={{ fontSize: 28 }}>🚗</span><span style={{ fontSize: 11 }}>Add photos</span></div>
          }
          <div style={{ position: 'absolute', bottom: 6, right: 8, background: 'rgba(0,0,0,0.6)', color: '#fff', fontSize: 10, padding: '2px 7px', borderRadius: 5 }}>📷 Photos</div>
        </div>
      )}

      <div style={{ padding: 14, flex: 1, display: 'flex', flexDirection: 'column', gap: 10 }}>
        {/* Header row */}
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 13, lineHeight: 1.35, marginBottom: 3 }}>{v.label}</div>
            <div style={{ fontSize: 11, color: 'var(--muted)' }}>
              {[v.year, v.make, v.model].filter(Boolean).join(' ') || '—'}
              {v.fuelType ? ` · ${v.fuelType}` : ''}
            </div>
          </div>
          <StatusPill status={v.status} />
        </div>

        {/* Key facts grid */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '5px 12px', fontSize: 12 }}>
          <div style={{ color: 'var(--muted)' }}>Plate</div>
          <div style={{ fontWeight: 600 }}>{v.plate || '—'}</div>
          <div style={{ color: 'var(--muted)' }}>VIN</div>
          <div style={{ fontWeight: 600, fontFamily: 'monospace', fontSize: 11, wordBreak: 'break-all' }}>{v.vin || '—'}</div>
          {v.dateReceived && <>
            <div style={{ color: 'var(--muted)' }}>Received</div>
            <div style={{ fontWeight: 600 }}>{new Date(v.dateReceived).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</div>
          </>}
        </div>

        {/* Assigned techs */}
        {techList.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            {techList.map(t => {
              const c = techColor(t);
              return <span key={t} style={{ background: c.bg, color: c.color, border: `1px solid ${c.border}`, borderRadius: 20, padding: '2px 9px', fontSize: 11, fontWeight: 600 }}>{t}</span>;
            })}
          </div>
        )}

        {/* Issues */}
        {v.issues && (
          <div style={{ background: '#fff8f0', border: '1px solid #fed7aa', borderRadius: 8, padding: '7px 10px', fontSize: 12 }}>
            <div style={{ fontWeight: 700, fontSize: 11, color: '#92400e', marginBottom: 3, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Issues</div>
            <div style={{ color: '#78350f', lineHeight: 1.5 }}>{v.issues}</div>
          </div>
        )}

        {/* Expand for more details */}
        {(v.damageIntake || v.partsNeeded || v.partsExchanged || v.issuesResolved) && (
          <>
            <button onClick={() => setExpanded(x => !x)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--accent, #cc0000)', fontSize: 12, fontWeight: 600, textAlign: 'left', padding: 0 }}>
              {expanded ? '▲ Hide details' : '▼ More details'}
            </button>
            {expanded && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--line)', paddingTop: 8 }}>
                {v.damageIntake && (
                  <div style={{ background: '#fff0f0', border: '1px solid #fcc', borderRadius: 8, padding: '7px 10px', fontSize: 12 }}>
                    <div style={{ fontWeight: 700, fontSize: 11, color: '#991b1b', marginBottom: 2, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Damage on Intake</div>
                    <div style={{ color: '#7f1d1d' }}>{v.damageIntake}</div>
                  </div>
                )}
                {v.partsNeeded && (
                  <div style={{ fontSize: 12 }}><span style={{ fontWeight: 700, color: 'var(--muted)' }}>Parts Needed: </span>{v.partsNeeded}</div>
                )}
                {v.partsExchanged && (
                  <div style={{ fontSize: 12 }}><span style={{ fontWeight: 700, color: 'var(--muted)' }}>Parts Exchanged: </span>{v.partsExchanged}</div>
                )}
                {v.issuesResolved && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                    <span style={{ color: '#166534', fontWeight: 700 }}>✓ Issues Resolved</span>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </article>
  );
}

// ── Return Job Modal ─────────────────────────────────────────────
interface ReturnContext {
  originalResolved: string;
  sameIssue:        string;
  reason:           string;
  newSymptoms:      string;
}

function ReturnJobModal({ vehicle, onCancel, onConfirm }: {
  vehicle:   VehicleRecord;
  onCancel:  () => void;
  onConfirm: (ctx: ReturnContext) => Promise<void>;
}) {
  const [originalResolved, setOriginalResolved] = useState('');
  const [sameIssue,        setSameIssue]        = useState('');
  const [reason,           setReason]            = useState('');
  const [newSymptoms,      setNewSymptoms]       = useState('');
  const [submitting,       setSubmitting]        = useState(false);
  const [error,            setError]             = useState('');

  const canSubmit = originalResolved && sameIssue && reason.trim().length > 3;

  async function handleConfirm() {
    if (!canSubmit) { setError('Please answer all required questions and enter a return reason.'); return; }
    setSubmitting(true);
    try { await onConfirm({ originalResolved, sameIssue, reason: reason.trim(), newSymptoms: newSymptoms.trim() }); }
    finally { setSubmitting(false); }
  }

  const radioStyle = (selected: boolean) => ({
    display: 'flex', alignItems: 'center', gap: 10,
    padding: '10px 14px', borderRadius: 8, cursor: 'pointer',
    border: `1.5px solid ${selected ? '#f59e0b' : 'var(--line)'}`,
    background: selected ? 'rgba(245,158,11,0.08)' : 'var(--surface)',
    marginBottom: 6, fontSize: 13, fontWeight: selected ? 700 : 500,
    color: selected ? '#b45309' : 'var(--text)',
    transition: 'all .12s',
  } as React.CSSProperties);

  const inp: React.CSSProperties = {
    width: '100%', padding: '9px 12px', borderRadius: 8,
    border: '1.5px solid var(--line)', background: 'var(--surface)',
    fontSize: 13, color: 'var(--text)', boxSizing: 'border-box',
    fontFamily: 'inherit', resize: 'vertical',
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
      onClick={e => { if (e.target === e.currentTarget) onCancel(); }}>
      <div style={{ background: 'var(--surface)', borderRadius: 16, width: '100%', maxWidth: 520, maxHeight: '90vh', overflowY: 'auto', padding: 28, boxShadow: '0 24px 64px rgba(0,0,0,0.35)' }}>

        {/* Header */}
        <div style={{ marginBottom: 22 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
            <span style={{ fontSize: 22 }}>↩</span>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>Return Job Assessment</h2>
          </div>
          <div style={{ fontSize: 13, color: 'var(--muted)' }}>{vehicle.label} · {vehicle.plate || vehicle.vin || '—'}</div>
          <div style={{ marginTop: 10, padding: '8px 12px', background: '#fef3c7', border: '1px solid #fde68a', borderRadius: 8, fontSize: 12, color: '#92400e', fontWeight: 600 }}>
            Vehicle status will be set to <strong>In Progress</strong> and a new Job Card will open.
          </div>
        </div>

        {/* Q1 */}
        <div style={{ marginBottom: 20 }}>
          <div className="section-label" style={{ marginBottom: 10 }}>
            1. Was the original issue resolved when the vehicle left? *
          </div>
          {[
            { value: 'Yes — fully resolved',    label: '✓ Yes — fully resolved' },
            { value: 'Partially resolved',       label: '⚠ Partially resolved' },
            { value: 'No — still present',       label: '✗ No — still present when it left' },
          ].map(opt => (
            <div key={opt.value} style={radioStyle(originalResolved === opt.value)} onClick={() => setOriginalResolved(opt.value)}>
              <div style={{ width: 16, height: 16, borderRadius: '50%', border: `2px solid ${originalResolved === opt.value ? '#f59e0b' : '#cbd5e1'}`, background: originalResolved === opt.value ? '#f59e0b' : 'transparent', flexShrink: 0, transition: 'all .12s' }} />
              {opt.label}
            </div>
          ))}
        </div>

        {/* Q2 */}
        <div style={{ marginBottom: 20 }}>
          <div className="section-label" style={{ marginBottom: 10 }}>
            2. Is this return related to the previous issue? *
          </div>
          {[
            { value: 'Same issue',                  label: '🔁 Same issue — not fixed' },
            { value: 'Related issue (same system)',  label: '🔗 Related issue (same system/component)' },
            { value: 'New / unrelated issue',        label: '🆕 New / unrelated issue' },
          ].map(opt => (
            <div key={opt.value} style={radioStyle(sameIssue === opt.value)} onClick={() => setSameIssue(opt.value)}>
              <div style={{ width: 16, height: 16, borderRadius: '50%', border: `2px solid ${sameIssue === opt.value ? '#f59e0b' : '#cbd5e1'}`, background: sameIssue === opt.value ? '#f59e0b' : 'transparent', flexShrink: 0, transition: 'all .12s' }} />
              {opt.label}
            </div>
          ))}
        </div>

        {/* Q3 — Return reason (required) */}
        <div style={{ marginBottom: 20 }}>
          <div className="section-label" style={{ marginBottom: 8 }}>
            3. Return reason — what is the customer reporting? *
          </div>
          <textarea
            value={reason}
            onChange={e => setReason(e.target.value)}
            placeholder="e.g. Noise still present on cold start. Customer says it got worse after service."
            rows={3}
            style={{ ...inp, borderColor: reason.trim().length > 3 ? '#22c55e' : 'var(--line)' }}
          />
        </div>

        {/* Q4 — New symptoms (optional) */}
        <div style={{ marginBottom: 24 }}>
          <div className="section-label" style={{ marginBottom: 8 }}>
            4. Any new symptoms since the vehicle left? <span style={{ fontWeight: 500, textTransform: 'none' }}>(optional)</span>
          </div>
          <textarea
            value={newSymptoms}
            onChange={e => setNewSymptoms(e.target.value)}
            placeholder="e.g. New vibration at highway speed, warning light appeared…"
            rows={2}
            style={inp}
          />
        </div>

        {error && (
          <div style={{ marginBottom: 14, padding: '8px 12px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, fontSize: 12, color: '#dc2626' }}>
            {error}
          </div>
        )}

        {/* Actions */}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button onClick={onCancel} disabled={submitting} style={{ padding: '9px 20px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-soft)', color: 'var(--text)', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
            Cancel
          </button>
          <button
            onClick={handleConfirm}
            disabled={!canSubmit || submitting}
            onMouseEnter={e => { if (canSubmit) { e.currentTarget.style.background = '#f59e0b'; e.currentTarget.style.color = '#fff'; } }}
            onMouseLeave={e => { if (canSubmit) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#f59e0b'; } }}
            style={{ padding: '9px 22px', borderRadius: 999, border: canSubmit ? '2px solid #f59e0b' : '1px solid #e2e8f0', background: 'transparent', color: canSubmit ? '#f59e0b' : '#94a3b8', fontSize: 13, fontWeight: 700, cursor: canSubmit ? 'pointer' : 'not-allowed', transition: 'background .12s, color .12s' }}
          >
            {submitting ? 'Processing…' : '↩ Confirm Return — Set to In Progress'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Vehicle Edit Drawer ─────────────────────────────────────────
const STATUSES = ['In Progress', 'Pending Parts', 'Pending Approval', 'Completed', 'Returned Job', 'Active', 'No open jobs', 'Archived'];

const KANBAN_COLUMNS = [
  { status: 'Pending Approval', label: 'Pending Customer Approval', icon: '⏳', color: '#7e22ce', bg: '#fdf4ff', border: '#e9d5ff', headerBg: '#ede9fe', extraStatuses: [] as string[] },
  { status: 'In Progress',      label: 'Work In Progress',          icon: '🔧', color: '#1e40af', bg: '#dbeafe', border: '#bfdbfe', headerBg: '#dbeafe', extraStatuses: [] as string[] },
  { status: 'Pending Parts',    label: 'Pending Parts',             icon: '📦', color: '#9a3412', bg: '#ffedd5', border: '#fed7aa', headerBg: '#ffedd5', extraStatuses: [] as string[] },
  { status: 'Completed',        label: 'Completed',                 icon: '✅', color: '#166534', bg: '#dcfce7', border: '#bbf7d0', headerBg: '#dcfce7', extraStatuses: [] as string[] },
  { status: 'Returned Job',     label: 'Returned Job',              icon: '↩',  color: '#b45309', bg: '#fef9c3', border: '#fde68a', headerBg: '#fef9c3', extraStatuses: [] as string[] },
  { status: 'Active',           label: 'Active / No Open Jobs',     icon: '🟢', color: '#166534', bg: '#f0fdf4', border: '#bbf7d0', headerBg: '#f0fdf4', extraStatuses: ['No open jobs', 'Pending'] },
  { status: 'Archived',         label: 'Archived',                  icon: '🗄', color: '#6b7280', bg: '#f3f4f6', border: '#d1d5db', headerBg: '#f3f4f6', extraStatuses: [] as string[] },
];

function VehicleDrawer({ vehicle, customers, allVehicles, technicians, thumbUrls, onClose, onSaved, onDelete, onPhotos, onJobCard, onReturnJob, onCreateInvoice, onSwitchVehicle, onGoToCustomer, onCustomerCreated, onGoToModule, onThumbsUpdated }: {
  vehicle: VehicleRecord;
  customers: Customer[];
  allVehicles: VehicleRecord[];
  technicians: Technician[];
  thumbUrls?: string[];
  onClose: () => void;
  onSaved: (v: VehicleRecord) => void;
  onDelete: () => void;
  onPhotos: () => void;
  onJobCard: () => void;
  onReturnJob: () => void;
  onCreateInvoice: () => void;
  onSwitchVehicle: (v: VehicleRecord) => void;
  onGoToCustomer: (customerId: string) => void;
  onCustomerCreated: (c: Customer) => void;
  onGoToModule: (module: string, extra?: Record<string, unknown>) => void;
  onThumbsUpdated?: (vehicleId: string, urls: string[]) => void;
}) {
  // This drawer offered Create Invoice to every role, gated on nothing at all.
  // Same two questions as the header and Repair Orders, from the same hook.
  const { shopId: drawerShopId } = useShop();
  const { can, canUseModule } = useCapabilities(drawerShopId);
  const canInvoice = can('invoices.manage') && canUseModule('invoices');
  // Advisors do not see invoices (docs/ai/advisor-voice-plan.md, G7): the
  // lifecycle neither fetches them nor shows the Invoice step.
  const { canSeeInvoices } = useMoneyAccess();

  const [f, setF] = useState({ ...vehicle });
  const [saving, setSaving] = useState(false);
  // Local image state for lightbox + inline upload
  const [drawerImages, setDrawerImages] = useState<Array<{id: string; url: string; storagePath?: string; label: string}>>([]);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [showCamera, setShowCamera] = useState(false);
  const photoUploadRef = useRef<HTMLInputElement>(null);

  /**
   * Counts the fetches this drawer has started.
   *
   * A slow fetch for the previous vehicle, or one issued before an upload,
   * must not paint over what is on screen now — that is the same "my photo
   * vanished" report from a different direction. Only the newest request is
   * allowed to write state; an upload bumps the counter too, so a response
   * already in flight when the user adds a photo is discarded rather than
   * replacing the new photo with the list that predates it.
   */
  const imagesRequest = useRef(0);

  // Seed from thumbUrls immediately, then fetch full list once
  useEffect(() => {
    if (thumbUrls?.length && drawerImages.length === 0) {
      setDrawerImages(thumbUrls.map((url, i) => ({ id: `seed-${i}`, url, label: '' })));
    }
    const mine = ++imagesRequest.current;
    fetchVehicleImages(vehicle.id).then(imgs => {
      if (imagesRequest.current !== mine) return;
      setDrawerImages(imgs);
    }).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicle.id]);

  async function handleInlineUpload(files: FileList | null) {
    if (!files?.length) return;
    setUploadingPhotos(true);
    // Invalidate any list fetch already in flight: it predates these uploads.
    imagesRequest.current++;
    const uploaded: VehicleImage[] = [];
    const failures: string[] = [];
    for (const file of Array.from(files)) {
      try {
        const img = await uploadVehicleImage(vehicle.id, file);
        uploaded.push(img);
      } catch (e) {
        // Was a bare skip. Uploads are now validated and compressed, so a
        // rejection is both more likely and more meaningful — "I chose a photo
        // and nothing happened" is the worst possible answer.
        failures.push(`${file.name}: ${e instanceof Error ? e.message : 'upload failed'}`);
      }
    }
    if (failures.length) notify(failures.length === 1 ? failures[0] : `${failures.length} photos were not uploaded. ${failures[0]}`);
    if (uploaded.length) {
      imagesRequest.current++;
      setDrawerImages(prev => {
        const next = [...prev.filter(i => !i.id.startsWith('seed-')), ...uploaded];
        onThumbsUpdated?.(vehicle.id, next.map(vehicleImageRef));
        return next;
      });
    }
    setUploadingPhotos(false);
    if (photoUploadRef.current) photoUploadRef.current.value = '';
  }
  const [err, setErr] = useState('');
  const [toast, setToast] = useState('');
  const [custSearch, setCustSearch] = useState('');
  const [showAddForCust, setShowAddForCust] = useState(false);
  const [pulledFrom, setPulledFrom] = useState<string | null>(null);
  const [pulling, setPulling] = useState(false);
  const [showVehicleIntelligence, setShowVehicleIntelligence] = useState(false);
  const [showOtherVehicles, setShowOtherVehicles] = useState(false);
  // OBD-II scans pushed from the shop's local scanner. Off by default; the
  // panel (and its fetch) only exist when the flag is on for this shop.
  const showDiagnostics = useFeatureFlag('vehicle_diagnostics');

  // Auto-decode VIN on mount if it's 17 chars and year/make are missing
  useEffect(() => {
    if (vehicle.vin?.length === 17 && (!vehicle.year || !vehicle.make)) {
      decodeVin(vehicle.vin);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // SI-10: Probe vehicle intelligence API — disabled:true means flags are OFF
  useEffect(() => {
    void (async () => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const res = await fetch('/api/intelligence/vehicle/' + vehicle.id, { signal: controller.signal }).catch(() => null);
        clearTimeout(timer);
        if (!res?.ok) return;
        const json = await res.json() as { disabled?: boolean } | null;
        if (!json?.disabled) setShowVehicleIntelligence(true);
      } catch { /* never throw */ }
    })();
  }, [vehicle.id]);
  const [lifecycle, setLifecycle] = useState<{
    jobCards: JobCardFull[];
    repairOrders: RepairOrder[];
    partsQuotations: PartsEstimate[];
    estimates: EstimateFull[];
    invoices: InvoiceFull[];
    loading: boolean;
  }>({ jobCards: [], repairOrders: [], partsQuotations: [], estimates: [], invoices: [], loading: true });
  const custInputRef = useRef<HTMLInputElement>(null);
  const [showInlineNewCust, setShowInlineNewCust] = useState(false);
  const [inlineNewCust, setInlineNewCust] = useState({ name: '', phone: '', email: '' });
  const [savingNewCust, setSavingNewCust] = useState(false);
  const [techDropdownOpen, setTechDropdownOpen] = useState(false);
  const [vinDecoding, setVinDecoding] = useState(false);
  const [vinDecodeMsg, setVinDecodeMsg] = useState('');
  const [showVinScan, setShowVinScan] = useState(false);
  const vinScanVideoRef = useRef<HTMLVideoElement>(null);
  const vinScanStreamRef = useRef<MediaStream | null>(null);
  const vinScanRafRef = useRef<number>(0);
  const vinFileRef = useRef<HTMLInputElement>(null);

  // Vehicles belonging to the currently-selected customer (excluding this one)
  const custVehicles = f.customerId ? allVehicles.filter(v => v.customerId === f.customerId && v.id !== vehicle.id) : [];

  function notify(msg: string) { setToast(msg); setTimeout(() => setToast(''), 2500); }
  function set(key: keyof VehicleRecord, val: unknown) { setF(prev => ({ ...prev, [key]: val })); }

  /**
   * Re-sync the form after catalogue enrichment wrote to the vehicle.
   *
   * `f` is snapshotted from `vehicle` when the drawer opens and is never
   * re-read, so without this an applied `fuelType` would be sent back stale
   * on the next Save and silently undone. The rule itself lives in
   * `lib/vehicles/enrichmentSync.ts` because it is pure and therefore
   * testable, which a closure inside this component would not be.
   */
  function syncEnrichedFields(applied: AppliedField[]) {
    setF(prev => applyEnrichedFieldsToForm(prev, applied));
  }

  async function pullFromRO(silent = false) {
    setPulling(true);
    try {
      const vLabel = vehicle.label?.trim().toLowerCase() ?? '';
      const vCustId = vehicle.customerId ?? '';

      // Nothing to match on. A blank label previously matched every job card
      // whose vehicle contained an empty string, i.e. all of them.
      if (!vLabel) {
        if (!silent) notify('Give the vehicle a label first — there is nothing to match a Repair Order against.');
        return;
      }

      // Repair orders and job cards reference a vehicle by name, not by id, so
      // the label is all there is to match on. That makes an exact match the
      // only safe one: a vehicle labelled "Hyundai" once substring-matched
      // every Hyundai in the shop and pulled a different car's technicians
      // into a brand-new record.
      const sameCustomer = (recordCustId: string | undefined) =>
        !vCustId || !recordCustId || recordCustId === vCustId;

      // ── 1. Try Repair Orders first ────────────────────────────────
      const allROs = await fetchRepairOrders();
      const matchedROs = allROs
        .filter(ro => ro.vehicle?.trim().toLowerCase() === vLabel && sameCustomer(ro.customerId))
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      const ro: RepairOrder | undefined = matchedROs[0];

      // ── 2. Try Job Cards as fallback (or supplement) ──────────────
      const allJCs = await fetchJobCards();
      const matchedJCs = allJCs
        .filter(jc => jc.vehicle?.trim().toLowerCase() === vLabel)
        .sort((a, b) => new Date(b.checkInDate).getTime() - new Date(a.checkInDate).getTime());
      const jc = matchedJCs[0];

      if (!ro && !jc) {
        if (!silent) notify('No linked Repair Order or Job Card found for this vehicle.');
        return;
      }

      // Build parts string from RO parts list
      const partsList = ro?.parts?.length
        ? ro.parts.map(p => `${p.description}${p.partNumber ? ` (${p.partNumber})` : ''} ×${p.qty}`).join('\n')
        : '';

      // Job card techs as semicolon string
      const jcTech = jc?.technicians?.length ? jc.technicians.join('; ') : '';

      // silent (auto-pull on open): saved values win — only fill blanks, so a
      // user's saved edits are never clobbered when reopening the vehicle.
      // manual (Pull from RO button): RO values win — explicit refresh intent.
      const pick = (roVal: string, prevVal: string) =>
        silent ? (prevVal || roVal) : (roVal || prevVal);

      const roRecommendation = ro
        ? ((ro.cause ? `Cause: ${ro.cause}` : '') +
           (ro.cause && ro.correction ? '\n' : '') +
           (ro.correction ? `Correction: ${ro.correction}` : ''))
        : '';

      setF(prev => ({
        ...prev,
        issues:         pick(ro?.concern    || jc?.notes || '', prev.issues),
        // damageIntake is deliberately NOT pulled from the RO: the RO has no
        // damage field — its `notes` are internal shop notes, and mapping them
        // here kept refilling Damage at Intake with work-needed text after the
        // user cleared or moved it. Damage at intake is owned by this form only.
        partsNeeded:    pick(partsList,                         prev.partsNeeded),
        partsExchanged: pick(ro?.correction || '',              prev.partsExchanged),
        flatRateLak:    silent
          ? (prev.flatRateLak || (ro?.flatRateCost != null ? ro.flatRateCost : prev.flatRateLak))
          : (ro?.flatRateCost != null ? ro.flatRateCost : prev.flatRateLak),
        assignedTech:   pick(ro?.technician || jcTech,          prev.assignedTech),
        recommendation: pick(roRecommendation,                  prev.recommendation),
      }));

      const source = ro ? ro.roNumber : (jc ? jc.id : '');
      setPulledFrom(source);
      if (!silent) notify(`Pulled from ${source}`);
    } catch { if (!silent) notify('Could not fetch linked records.'); }
    finally { setPulling(false); }
  }

  // Auto-pull on open — fills only empty fields (|| prev.x guards prevent overwrites).
  // Skipped for a record being created: there is no history for a vehicle that
  // does not exist yet, so anything pulled in belongs to a different car. The
  // "Pull from RO" button is still there if the operator decides otherwise.
  useEffect(() => { if (vehicle.id) pullFromRO(true); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Lifecycle: fetch all linked records for this vehicle
  useEffect(() => {
    const vLabel = vehicle.label?.toLowerCase() ?? '';
    const match = (s: string) => s?.toLowerCase() === vLabel;
    Promise.all([
      fetchJobCards(),
      fetchRepairOrders(),
      fetchPartsEstimates(),
      fetchEstimates(),
      canSeeInvoices ? fetchInvoices() : Promise.resolve([] as InvoiceFull[]),
    ]).then(([jcs, ros, pqs, ests, invs]) => {
      setLifecycle({
        jobCards:       jcs.filter(j => match(j.vehicle)),
        repairOrders:   ros.filter(r => match(r.vehicle)),
        partsQuotations: pqs.filter(q => match(q.vehicle)),
        estimates:      ests.filter(e => match(e.vehicle)),
        invoices:       invs.filter(i => match(i.vehicle)),
        loading: false,
      });
    }).catch(() => setLifecycle(l => ({ ...l, loading: false })));
  }, [vehicle.id, vehicle.label, canSeeInvoices]); // eslint-disable-line react-hooks/exhaustive-deps

  async function decodeVin(vin: string) {
    if (vin.length !== 17) return;
    setVinDecoding(true); setVinDecodeMsg('');
    try {
      const res = await fetch(`https://vpic.nhtsa.dot.gov/api/vehicles/decodevin/${vin}?format=json`);
      const json = await res.json();
      const get = (var_: string) => (json.Results as {Variable: string; Value: string | null}[])
        .find(r => r.Variable === var_)?.Value || '';
      const year  = get('Model Year');
      const make  = get('Make');
      const model = get('Model');
      const fuel  = get('Fuel Type - Primary');
      if (!year && !make && !model) { setVinDecodeMsg('VIN not found in NHTSA database.'); return; }
      const fuelMapped = fuel.includes('Diesel') ? 'Diesel'
        : fuel.includes('Electric') && fuel.includes('Gas') ? 'Hybrid'
        : fuel.includes('Electric') ? 'EV'
        : fuel.includes('Gasoline') || fuel.includes('Petrol') ? 'Petrol'
        : fuel || '';
      const makeFmt = make ? make.charAt(0) + make.slice(1).toLowerCase() : '';
      setF(prev => {
        const autoLabel = !prev.label && year && makeFmt
          ? `${year} ${makeFmt}${model ? ' ' + model : ''}`.trim()
          : prev.label;
        return {
          ...prev,
          year:     year     || prev.year,
          make:     makeFmt  || prev.make,
          model:    model    || prev.model,
          fuelType: fuelMapped || prev.fuelType,
          label:    autoLabel,
        };
      });
      setVinDecodeMsg(`✓ Decoded: ${year} ${make} ${model}`);
    } catch { setVinDecodeMsg('Decode failed — check connection.'); }
    finally { setVinDecoding(false); }
  }

  function stopVinScan() {
    vinScanStreamRef.current?.getTracks().forEach(t => t.stop());
    vinScanStreamRef.current = null;
    cancelAnimationFrame(vinScanRafRef.current);
    setShowVinScan(false);
  }

  async function startVinScan() {
    setShowVinScan(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      vinScanStreamRef.current = stream;
      setTimeout(() => {
        if (vinScanVideoRef.current) {
          vinScanVideoRef.current.srcObject = stream;
          vinScanVideoRef.current.play();
          scanFrames();
        }
      }, 100);
    } catch { setShowVinScan(false); vinFileRef.current?.click(); }
  }

  function scanFrames() {
    if (!vinScanVideoRef.current || !vinScanStreamRef.current) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const BD = (window as any).BarcodeDetector;
    if (!BD) { stopVinScan(); vinFileRef.current?.click(); return; }
    const detector = new BD({ formats: ['code_39', 'code_128', 'qr_code', 'pdf417', 'data_matrix'] });
    const tick = async () => {
      if (!vinScanVideoRef.current || !vinScanStreamRef.current) return;
      try {
        const barcodes = await detector.detect(vinScanVideoRef.current);
        for (const bc of barcodes) {
          const raw = bc.rawValue?.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 17);
          if (raw && raw.length === 17) {
            stopVinScan();
            setF(prev => ({ ...prev, vin: raw }));
            setVinDecodeMsg('');
            decodeVin(raw);
            return;
          }
        }
      } catch { /* keep scanning */ }
      vinScanRafRef.current = requestAnimationFrame(tick);
    };
    vinScanRafRef.current = requestAnimationFrame(tick);
  }

  async function handleVinFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const BD2 = (window as any).BarcodeDetector;
    if (!BD2) { setVinDecodeMsg('Barcode scanning not supported on this browser.'); return; }
    const detector = new BD2({ formats: ['code_39', 'code_128', 'qr_code', 'pdf417', 'data_matrix'] });
    const bitmap = await createImageBitmap(file);
    try {
      const barcodes = await detector.detect(bitmap);
      for (const bc of barcodes) {
        const raw = bc.rawValue?.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 17);
        if (raw && raw.length === 17) {
          setF(prev => ({ ...prev, vin: raw }));
          setVinDecodeMsg('');
          decodeVin(raw);
          return;
        }
      }
      setVinDecodeMsg('No VIN barcode found in photo. Try again closer to the barcode.');
    } catch { setVinDecodeMsg('Could not read barcode from photo.'); }
    e.target.value = '';
  }

  async function quickStatus(newStatus: string) {
    setSaving(true); setErr('');
    try {
      await updateVehicle(vehicle.id, {
        customerId: f.customerId, vin: f.vin, label: f.label, trim: f.trim,
        engine: f.engine, transmission: f.transmission, mileage: f.mileage,
        plate: f.plate, status: newStatus, recommendation: f.recommendation,
      });
      const updated = { ...f, status: newStatus } as VehicleRecord;
      setF(updated);
      onSaved(updated);
      notify(`Status → ${newStatus}`);
    } catch (e: unknown) {
      setErr('Update failed: ' + (e instanceof Error ? e.message : (e as {message?: string})?.message ?? String(e)));
    } finally { setSaving(false); }
  }

  function handleCustSelect(customerId: string) {
    set('customerId', customerId);
    setCustSearch('');
    setShowAddForCust(false);
  }

  async function handleSave() {
    // If user typed in the customer search but never selected/created one, warn them
    if (custSearch.trim() && !f.customerId) {
      setErr('Please select a customer from the list or click "Create & Assign" to add the new customer first.');
      return;
    }
    setSaving(true); setErr('');
    try {
      // Save basic vehicle fields
      await updateVehicle(vehicle.id, {
        customerId: f.customerId, vin: f.vin, label: f.label, trim: f.trim,
        engine: f.engine, transmission: f.transmission, mileage: f.mileage,
        plate: f.plate, status: f.status, recommendation: f.recommendation,
      });
      // Save service record fields
      await updateVehicleServiceRecord(vehicle.id, {
        make: f.make, model: f.model, year: f.year, fuelType: f.fuelType,
        issues: f.issues, damageIntake: f.damageIntake, issuesResolved: f.issuesResolved,
        partsExchanged: f.partsExchanged, partsNeeded: f.partsNeeded,
        flatRateLak: f.flatRateLak, assignedTech: f.assignedTech,
        dateReceived: f.dateReceived || new Date().toISOString().slice(0, 10), techPayEntries: f.techPayEntries,
      });
      notify('Saved!');
      onSaved(f as VehicleRecord);
    } catch (e: unknown) {
      setErr('Save failed: ' + (e instanceof Error ? e.message : (e as {message?: string})?.message ?? String(e)));
    } finally { setSaving(false); }
  }

  const inp: React.CSSProperties = { width: '100%', padding: '7px 10px', borderRadius: 7, border: '1px solid var(--line)', background: 'var(--surface-soft)', color: 'var(--text)', fontSize: 13, boxSizing: 'border-box' };
  const label: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 4, display: 'block' };
  function row(l: string, el: React.ReactNode) {
    return (
      <div style={{ marginBottom: 12 }}>
        <span style={label}>{l}</span>
        {el}
      </div>
    );
  }

  return (
    <>
      {/* Backdrop */}
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 1100 }} />
      {/* Full-screen modal */}
      <div onClick={e => { if (e.target === e.currentTarget) onClose(); }} style={{ position: 'fixed', inset: 0, zIndex: 1101, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '24px 16px', overflowY: 'auto' }}>
      <div onClick={e => e.stopPropagation()} style={{ background: 'var(--surface)', borderRadius: 16, width: '100%', maxWidth: 1100, boxShadow: '0 24px 80px rgba(0,0,0,0.35)', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        {toast && <div style={{ position: 'sticky', top: 0, zIndex: 10, background: '#16a34a', color: '#fff', padding: '8px 16px', fontSize: 13, fontWeight: 600 }}>{toast}</div>}

        {/* Header */}
        <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexShrink: 0 }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 16 }}>{f.label || 'Vehicle'}</div>
            <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>{f.plate || 'No plate'} · {f.vin || 'No VIN'}</div>
          </div>
          <button onClick={onClose} style={{ background: 'var(--surface-soft)', border: 'none', borderRadius: 7, width: 30, height: 30, cursor: 'pointer', fontSize: 16, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✕</button>
        </div>

        {/* Status badge in header area */}
        {f.status && (
          <div style={{ padding: '6px 20px', background: statusColor(f.status).bg, borderBottom: '1px solid ' + statusColor(f.status).border, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 11, fontWeight: 800, color: statusColor(f.status).color, textTransform: 'uppercase', letterSpacing: '0.07em' }}>● {f.status}</span>
            {f.status === 'Pending Approval' && <span style={{ fontSize: 11, color: '#7e22ce' }}>— Awaiting customer decision on repair</span>}
            {f.status === 'Archived' && <span style={{ fontSize: 11, color: '#6b7280' }}>— Vehicle archived for future reference</span>}
            {f.status === 'Returned Job' && <span style={{ fontSize: 11, color: '#b45309' }}>— Click ↩ Return Job below to assess and reopen</span>}
          </div>
        )}

        {/* ── Returned Job Alert Banner ── */}
        {vehicle.status === 'Returned Job' && (
          <div style={{ margin: '12px 20px 0', padding: '12px 16px', background: '#fef3c7', border: '1.5px solid #fbbf24', borderRadius: 10, display: 'flex', alignItems: 'flex-start', gap: 12, flexShrink: 0 }}>
            <span style={{ fontSize: 20, flexShrink: 0 }}>↩</span>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 800, color: '#92400e', marginBottom: 3 }}>This vehicle was returned</div>
              {vehicle.recommendation?.startsWith('↩ RETURNED') ? (
                <pre style={{ margin: 0, fontFamily: 'inherit', fontSize: 12, color: '#78350f', whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{vehicle.recommendation}</pre>
              ) : (
                <div style={{ fontSize: 12, color: '#78350f' }}>Click <strong>↩ Return Job</strong> below to record why this vehicle is back and start a new Job Card.</div>
              )}
            </div>
          </div>
        )}

        {/* Owner card */}
        {(() => {
          const owner = customers.find(c => c.id === f.customerId);
          if (owner) {
            return (
              <button
                onClick={() => { onClose(); onGoToCustomer(owner.id); }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 12,
                  margin: '10px 20px 0', padding: '10px 14px',
                  background: 'rgba(37,99,235,0.06)', border: '1px solid rgba(37,99,235,0.2)',
                  borderRadius: 10, cursor: 'pointer', width: 'calc(100% - 40px)',
                  textAlign: 'left', transition: 'background .15s',
                }}
                onMouseEnter={e => (e.currentTarget.style.background = 'rgba(37,99,235,0.12)')}
                onMouseLeave={e => (e.currentTarget.style.background = 'rgba(37,99,235,0.06)')}
                title="Go to customer record"
              >
                <div style={{ width: 36, height: 36, borderRadius: '50%', background: 'rgba(37,99,235,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 15, fontWeight: 700, color: '#1d4ed8', flexShrink: 0 }}>
                  {owner.name.charAt(0).toUpperCase()}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 11, color: '#64748b', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 2 }}>Owner</div>
                  <div style={{ fontSize: 13, color: '#1d4ed8', fontWeight: 700 }}>{owner.name}</div>
                  {owner.phone && <div style={{ fontSize: 11, color: '#3b82f6', marginTop: 1 }}>📞 {owner.phone}</div>}
                  {owner.email && !owner.phone && <div style={{ fontSize: 11, color: '#3b82f6', marginTop: 1 }}>✉ {owner.email}</div>}
                </div>
                <div style={{ fontSize: 11, color: '#2563eb', fontWeight: 600, flexShrink: 0 }}>View →</div>
              </button>
            );
          }
          return (
            <button
              onClick={() => { custInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => custInputRef.current?.focus(), 200); }}
              style={{
                display: 'flex', alignItems: 'center', gap: 12,
                margin: '10px 20px 0', padding: '10px 14px',
                background: 'rgba(251,191,36,0.06)', border: '1px dashed rgba(251,191,36,0.5)',
                borderRadius: 10, width: 'calc(100% - 40px)', cursor: 'pointer', textAlign: 'left',
                transition: 'background .15s',
              }}
              onMouseEnter={e => (e.currentTarget.style.background = 'rgba(251,191,36,0.12)')}
              onMouseLeave={e => (e.currentTarget.style.background = 'rgba(251,191,36,0.06)')}
              title="Assign a customer to this vehicle"
            >
              <div style={{ width: 36, height: 36, borderRadius: '50%', background: 'rgba(251,191,36,0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18, flexShrink: 0 }}>
                👤
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 11, color: '#64748b', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 2 }}>Owner</div>
                <div style={{ fontSize: 12, color: '#92400e' }}>No customer assigned — tap to assign</div>
              </div>
              <div style={{ fontSize: 11, color: '#b45309', fontWeight: 600, flexShrink: 0 }}>+ Add →</div>
            </button>
          );
        })()}

        {/* Action buttons row 1 */}
        <div style={{ display: 'flex', gap: 8, padding: '12px 20px 6px', flexShrink: 0, flexWrap: 'wrap' }}>
          <button onClick={onJobCard}
            onMouseEnter={e => { e.currentTarget.style.background = 'var(--accent,#cc0000)'; e.currentTarget.style.color = '#fff'; }}
            onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--accent,#cc0000)'; }}
            style={{ flex: 1, padding: '8px', borderRadius: 999, border: '2px solid var(--accent,#cc0000)', background: 'transparent', color: 'var(--accent,#cc0000)', fontSize: 12, fontWeight: 700, cursor: 'pointer', transition: 'background .15s, color .15s' }}>ï¼‹ Job Card</button>
          <button onClick={onReturnJob} style={{ flex: 1, padding: '8px', borderRadius: 8, border: '1px solid #f59e0b', background: 'rgba(245,158,11,0.08)', color: '#b45309', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>↩ Return Job</button>
          {canInvoice && <button onClick={onCreateInvoice} style={{ flex: 1, padding: '8px', borderRadius: 8, border: '1px solid #22c55e', background: 'rgba(34,197,94,0.08)', color: '#16a34a', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>🧾 Create Invoice</button>}
          <button onClick={onPhotos}  style={{ flex: 1, padding: '8px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-soft)', color: 'var(--text)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>📷 Photos</button>
          <AddReminderButton link={{ kind: 'vehicle', id: vehicle.id }} label={vehicle.label || 'this vehicle'}
            style={{ padding: '8px', borderRadius: 8, fontWeight: 600 }} />
          <button onClick={onDelete}  style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid #fca5a5', background: '#fff0f0', color: '#dc2626', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>🗑 Delete</button>
        </div>

        {/* Action buttons row 2 — status shortcuts */}
        <div style={{ display: 'flex', gap: 6, padding: '0 20px 10px', borderBottom: '1px solid var(--line)', flexShrink: 0, flexWrap: 'wrap' }}>
          {f.status !== 'Pending Approval' && f.status !== 'Archived' && (
            <button disabled={saving} onClick={() => quickStatus('Pending Approval')}
              style={{ flex: 1, minWidth: '45%', padding: '6px 8px', borderRadius: 8, border: '2px solid #a855f7', background: 'rgba(168,85,247,0.08)', color: '#7e22ce', fontSize: 11, fontWeight: 700, cursor: saving ? 'not-allowed' : 'pointer' }}>
              ⏳ Pending Approval
            </button>
          )}
          {f.status === 'Pending Approval' && (
            <button disabled={saving} onClick={() => quickStatus('In Progress')}
              style={{ flex: 1, minWidth: '45%', padding: '6px 8px', borderRadius: 8, border: '1px solid #2196f3', background: 'rgba(33,150,243,0.08)', color: '#1e40af', fontSize: 11, fontWeight: 700, cursor: saving ? 'not-allowed' : 'pointer' }}>
              ✓ Approved — Resume Work
            </button>
          )}
          {f.status !== 'Pending Parts' && f.status !== 'Archived' && (
            <button disabled={saving} onClick={() => quickStatus('Pending Parts')}
              style={{ flex: 1, minWidth: '45%', padding: '6px 8px', borderRadius: 8, border: '1px solid #fed7aa', background: 'rgba(249,115,22,0.07)', color: '#9a3412', fontSize: 11, fontWeight: 700, cursor: saving ? 'not-allowed' : 'pointer' }}>
              📦 Pending Parts
            </button>
          )}
          {f.status === 'Pending Parts' && (
            <button disabled={saving} onClick={() => quickStatus('In Progress')}
              style={{ flex: 1, minWidth: '45%', padding: '6px 8px', borderRadius: 8, border: '1px solid #2196f3', background: 'rgba(33,150,243,0.08)', color: '#1e40af', fontSize: 11, fontWeight: 700, cursor: saving ? 'not-allowed' : 'pointer' }}>
              🔧 Parts In — Resume Work
            </button>
          )}
          {f.status !== 'Archived' ? (
            <button disabled={saving} onClick={() => quickStatus('Archived')}
              style={{ flex: 1, minWidth: '45%', padding: '6px 8px', borderRadius: 8, border: '1px solid #d1d5db', background: 'rgba(107,114,128,0.07)', color: '#6b7280', fontSize: 11, fontWeight: 700, cursor: saving ? 'not-allowed' : 'pointer' }}>
              🗄 Archive Vehicle
            </button>
          ) : (
            <button disabled={saving} onClick={() => quickStatus('Active')}
              style={{ flex: 1, minWidth: '45%', padding: '6px 8px', borderRadius: 8, border: '1px solid #22c55e', background: 'rgba(34,197,94,0.08)', color: '#166534', fontSize: 11, fontWeight: 700, cursor: saving ? 'not-allowed' : 'pointer' }}>
              ♻ Restore from Archive
            </button>
          )}
        </div>

        {/* Photo thumbnail strip */}
        <div style={{ padding: '10px 20px 2px', borderBottom: '1px solid var(--line)', flexShrink: 0 }}>
          <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 8, alignItems: 'center' }}>
            {drawerImages.length > 0 ? (
              <>
                {drawerImages.map((img, i) => (
                  <div
                    key={img.id}
                    onClick={() => setLightboxIdx(i)}
                    title="View full size"
                    style={{
                      flexShrink: 0, width: 80, height: 60, borderRadius: 8,
                      overflow: 'hidden', cursor: 'zoom-in', border: '1.5px solid var(--line)',
                      background: '#000', position: 'relative',
                      transition: 'border-color .15s, transform .15s',
                    }}
                    onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--accent,#cc0000)'; e.currentTarget.style.transform = 'scale(1.05)'; }}
                    onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--line)'; e.currentTarget.style.transform = 'scale(1)'; }}
                  >
                    <StorageImage url={vehicleImageRef(img)} alt={img.label} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                  </div>
                ))}
                <div
                  onClick={() => photoUploadRef.current?.click()}
                  title="Add more photos"
                  style={{
                    flexShrink: 0, width: 60, height: 60, borderRadius: 8,
                    border: '1.5px dashed var(--line)', background: 'var(--surface-soft)',
                    display: 'flex', flexDirection: 'column', alignItems: 'center',
                    justifyContent: 'center', cursor: 'pointer', gap: 2,
                    opacity: uploadingPhotos ? 0.5 : 1,
                  }}
                >
                  <span style={{ fontSize: 18 }}>{uploadingPhotos ? '⏳' : '📷'}</span>
                  <span style={{ fontSize: 9, color: 'var(--muted)', fontWeight: 600 }}>{uploadingPhotos ? '…' : 'ADD'}</span>
                </div>
              </>
            ) : (
              <>
              <button
                type="button"
                onClick={() => setShowCamera(true)}
                disabled={uploadingPhotos}
                title="Take a photo with the camera"
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                  minHeight: 48, padding: '8px 14px', borderRadius: 10, cursor: 'pointer',
                  border: 'none', color: '#fff', fontWeight: 700, fontSize: 13,
                  background: 'linear-gradient(135deg, var(--accent), var(--accent-2))',
                  opacity: uploadingPhotos ? 0.5 : 1, marginRight: 8,
                }}
              >
                📷 Take photo
              </button>
              <div
                onClick={() => photoUploadRef.current?.click()}
                title="Choose existing photos"
                style={{
                  display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer',
                  padding: '8px 12px', borderRadius: 10,
                  border: '1.5px dashed var(--line)', background: 'var(--surface-soft)',
                  flex: 1, opacity: uploadingPhotos ? 0.5 : 1,
                }}
              >
                <span style={{ fontSize: 22 }}>{uploadingPhotos ? '⏳' : '📷'}</span>
                <div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text)' }}>{uploadingPhotos ? 'Uploading…' : 'No photos yet'}</div>
                  <div style={{ fontSize: 11, color: 'var(--muted)' }}>Tap to choose from your files</div>
                </div>
              </div>
              </>
            )}
          </div>
        </div>
        <input
          ref={photoUploadRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: 'none' }}
          onChange={e => handleInlineUpload(e.target.files)}
        />

        {/* The camera, for the common case: a technician standing at the car.
            The picker above stays for a desktop with files already on disk,
            and CameraCapture falls back to it where there is no usable
            camera, so nothing is lost on either. */}
        {showCamera && (
          <CameraCapture
            title={`Photo — ${vehicle.label || 'vehicle'}`}
            onCancel={() => setShowCamera(false)}
            onCapture={file => {
              setShowCamera(false);
              const list = new DataTransfer();
              list.items.add(file);
              void handleInlineUpload(list.files);
            }}
          />
        )}

        {/* Lightbox */}
        {lightboxIdx !== null && drawerImages[lightboxIdx] && (() => {
          const img = drawerImages[lightboxIdx];
          const prev = () => setLightboxIdx(i => i !== null ? (i > 0 ? i - 1 : drawerImages.length - 1) : null);
          const next = () => setLightboxIdx(i => i !== null ? (i < drawerImages.length - 1 ? i + 1 : 0) : null);
          return (
            <div
              onClick={() => setLightboxIdx(null)}
              style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.92)', zIndex: 3000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <div onClick={e => e.stopPropagation()} style={{ position: 'relative', maxWidth: '92vw', maxHeight: '90vh', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                {/* Close */}
                <button
                  onClick={() => setLightboxIdx(null)}
                  style={{ position: 'absolute', top: -40, right: 0, background: 'rgba(255,255,255,0.12)', border: 'none', borderRadius: '50%', width: 34, height: 34, cursor: 'pointer', color: '#fff', fontSize: 18, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                >✕</button>

                {/* Main image */}
                <StorageImage
                  url={vehicleImageRef(img)}
                  alt={img.label}
                  loading="eager"
                  style={{ maxWidth: '90vw', maxHeight: '75vh', objectFit: 'contain', borderRadius: 10, boxShadow: '0 8px 48px rgba(0,0,0,0.6)' }}
                />

                {/* Counter + link */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                  <span style={{ color: 'rgba(255,255,255,0.5)', fontSize: 12 }}>{lightboxIdx + 1} / {drawerImages.length}</span>
                  <StorageLink
                    url={img.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: '#60a5fa', fontSize: 12, fontWeight: 600, textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 4 }}
                  >
                    🔗 Open full size ↗
                  </StorageLink>
                </div>

                {/* Thumbnail strip */}
                {drawerImages.length > 1 && (
                  <div style={{ display: 'flex', gap: 6, maxWidth: '90vw', overflowX: 'auto', paddingBottom: 4 }}>
                    {drawerImages.map((im, i) => (
                      <div
                        key={im.id}
                        onClick={() => setLightboxIdx(i)}
                        style={{
                          flexShrink: 0, width: 56, height: 42, borderRadius: 6, overflow: 'hidden',
                          cursor: 'pointer', border: i === lightboxIdx ? '2px solid #cc0000' : '2px solid transparent',
                          opacity: i === lightboxIdx ? 1 : 0.55, transition: 'opacity .15s, border-color .15s',
                        }}
                      >
                        <StorageImage url={vehicleImageRef(im)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Prev / Next */}
              {drawerImages.length > 1 && (
                <>
                  <button onClick={e => { e.stopPropagation(); prev(); }} style={{ position: 'absolute', left: 16, top: '50%', transform: 'translateY(-50%)', background: 'rgba(255,255,255,0.12)', border: 'none', borderRadius: '50%', width: 44, height: 44, cursor: 'pointer', color: '#fff', fontSize: 22, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>‹</button>
                  <button onClick={e => { e.stopPropagation(); next(); }} style={{ position: 'absolute', right: 16, top: '50%', transform: 'translateY(-50%)', background: 'rgba(255,255,255,0.12)', border: 'none', borderRadius: '50%', width: 44, height: 44, cursor: 'pointer', color: '#fff', fontSize: 22, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>›</button>
                </>
              )}
            </div>
          );
        })()}

        {/* Form body */}
        <div style={{ flex: 1, padding: '20px 28px', overflowY: 'auto' }}>
          {err && <div style={{ marginBottom: 12, padding: '8px 12px', background: '#fff0f0', border: '1px solid #fca5a5', borderRadius: 7, color: '#dc2626', fontSize: 12 }}>{err}</div>}

          {/* ── Vehicle Lifecycle Panel ── */}
          {(() => {
            const { jobCards, repairOrders, partsQuotations, estimates, invoices, loading } = lifecycle;
            const steps: {
              key: string; label: string; icon: string; module: string;
              records: { id: string; number: string; status: string }[];
              onCreate?: () => void; createLabel?: string;
            }[] = [
              {
                key: 'jobcard', label: 'Job Card', icon: '📋', module: 'job-cards',
                records: jobCards.map(j => ({ id: j.id, number: j.id, status: j.status })),
                onCreate: onJobCard, createLabel: 'New Job Card',
              },
              {
                key: 'ro', label: 'Repair Order', icon: '🔧', module: 'repair-orders',
                records: repairOrders.map(r => ({ id: r.id, number: r.roNumber, status: r.status })),
              },
              {
                key: 'partsquote', label: 'Parts Quotation', icon: '📦', module: 'parts-estimates',
                records: partsQuotations.map(q => ({ id: q.id, number: q.partName || q.id, status: q.status })),
              },
              {
                key: 'estimate', label: 'Estimate', icon: '📄', module: 'estimates',
                records: estimates.map(e => ({ id: e.id, number: e.estimateNumber, status: e.status })),
              },
              {
                key: 'invoice', label: 'Invoice', icon: '🧾', module: 'invoices',
                records: invoices.map(i => ({ id: i.id, number: i.invoiceNumber, status: i.status })),
                onCreate: onCreateInvoice, createLabel: 'Create Invoice',
              },
            ].filter(step => step.key !== 'invoice' || canSeeInvoices);

            const statusColor2 = (s: string) => {
              if (['Paid', 'Approved', 'Complete', 'Completed', 'Closed'].includes(s)) return { bg: '#dcfce7', color: '#166534', dot: '#22c55e' };
              if (['Draft', 'Open', 'Active'].includes(s)) return { bg: '#dbeafe', color: '#1e40af', dot: '#3b82f6' };
              if (['Void', 'Cancelled', 'Rejected'].includes(s)) return { bg: '#fee2e2', color: '#991b1b', dot: '#ef4444' };
              return { bg: 'var(--surface-soft)', color: 'var(--muted)', dot: '#94a3b8' };
            };

            return (
              <div style={{ marginBottom: 20, background: 'var(--surface-soft)', border: '1px solid var(--line)', borderRadius: 12, overflow: 'hidden' }}>
                <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="section-label" style={{ display: 'inline-block' }}>Vehicle Lifecycle</span>
                  {loading && <span style={{ fontSize: 11, color: 'var(--muted)' }}>Loading…</span>}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)' }}>
                  {steps.map((step, idx) => {
                    const hasRecords = step.records.length > 0;
                    const latest = step.records[step.records.length - 1];
                    const sc = latest ? statusColor2(latest.status) : null;
                    const isLast = idx === steps.length - 1;
                    return (
                      <div key={step.key} style={{ padding: '12px 10px', borderRight: isLast ? 'none' : '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'center', textAlign: 'center', position: 'relative' }}>
                        {/* Connector line */}
                        {!isLast && (
                          <div style={{ position: 'absolute', right: -1, top: '50%', transform: 'translateY(-50%)', width: 1, height: '60%', background: 'var(--line)' }} />
                        )}
                        {/* Icon + check */}
                        <div style={{ position: 'relative', display: 'inline-flex' }}>
                          <span style={{ fontSize: 22 }}>{step.icon}</span>
                          {hasRecords && (
                            <span style={{ position: 'absolute', bottom: -2, right: -4, width: 12, height: 12, borderRadius: '50%', background: '#22c55e', border: '2px solid var(--surface-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 7, color: '#fff', fontWeight: 900 }}>✓</span>
                          )}
                        </div>
                        <div style={{ fontSize: 11, fontWeight: 700, color: hasRecords ? 'var(--text)' : 'var(--muted)' }}>{step.label}</div>
                        {hasRecords ? (
                          <>
                            {step.records.map(r => (
                              <button key={r.id}
                                onClick={() => { onClose(); onGoToModule(step.module); }}
                                style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '2px 7px', borderRadius: 20, border: `1px solid ${sc!.dot}33`, background: sc!.bg, cursor: 'pointer', fontSize: 10, fontWeight: 700, color: sc!.color, whiteSpace: 'nowrap', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }}
                                title={`${r.number} · ${r.status}`}
                              >
                                <span style={{ width: 5, height: 5, borderRadius: '50%', background: sc!.dot, flexShrink: 0 }} />
                                {r.number.length > 10 ? r.number.slice(0, 10) + '…' : r.number}
                              </button>
                            ))}
                            <button onClick={() => { onClose(); onGoToModule(step.module); }}
                              style={{ fontSize: 10, color: '#2563eb', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600, padding: 0 }}>
                              View →
                            </button>
                          </>
                        ) : (
                          <button
                            onClick={step.onCreate ? step.onCreate : () => { onClose(); onGoToModule(step.module); }}
                            style={{ fontSize: 10, fontWeight: 700, color: '#dc2626', background: 'rgba(220,38,38,0.07)', border: '1px dashed #dc262633', borderRadius: 6, padding: '3px 8px', cursor: 'pointer' }}
                          >
                            {step.onCreate ? `+ ${step.createLabel}` : `Go to ${step.label}`}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 32 }}>
          <div>{/* ── LEFT: Basic Info ── */}
          <div className="section-label">Basic Info</div>

          {/* Status-reason callout — shown for statuses that need an explanation */}
          {['Pending', 'Pending Approval', 'Pending Parts', 'Returned Job'].includes(f.status) && (() => {
            const sc = statusColor(f.status);
            const statusLabels: Record<string, string> = {
              'Pending': 'Reason vehicle is Pending',
              'Pending Approval': 'Reason awaiting customer approval',
              'Pending Parts': 'Parts needed / reason parts are pending',
              'Returned Job': 'Reason for return / what went wrong',
            };
            return (
              <div style={{ marginBottom: 14, padding: '10px 14px', background: sc.bg, border: `1.5px solid ${sc.border}`, borderRadius: 10 }}>
                <div style={{ fontSize: 11, fontWeight: 800, color: sc.color, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span>📝</span> {statusLabels[f.status] ?? 'Status Note'}
                </div>
                <textarea
                  value={f.recommendation}
                  onChange={e => set('recommendation', e.target.value)}
                  placeholder={`Enter reason or notes for "${f.status}" status…`}
                  rows={3}
                  style={{ ...inp, resize: 'vertical', minHeight: 64, borderColor: sc.border, background: 'var(--surface)' }}
                />
                <div style={{ fontSize: 10, color: sc.color, marginTop: 4, opacity: 0.8 }}>This note is visible to all staff and saved with the vehicle record.</div>
              </div>
            );
          })()}

          {row('Vehicle Label', <input style={inp} value={f.label} onChange={e => set('label', e.target.value)} placeholder="2023 Ford F-150" />)}

          {/* ── Customer picker ── */}
          <div style={{ marginBottom: 12 }}>
            <span style={label}>Customer</span>
            <div style={{ position: 'relative' }}>
              <input
                ref={custInputRef}
                value={custSearch !== '' ? custSearch : (customers.find(c => c.id === f.customerId)?.name ?? '')}
                onChange={e => { setCustSearch(e.target.value); if (!e.target.value) set('customerId', ''); }}
                onFocus={e => { setCustSearch(''); e.target.select(); }}
                placeholder="Search customers…"
                style={{ ...inp, borderColor: f.customerId ? '#22c55e' : 'var(--line)' }}
              />
              {custSearch && (
                <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 200, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.2)', maxHeight: 320, overflowY: 'auto', marginTop: 2 }}>
                  {customers.filter(c => c.name.toLowerCase().includes(custSearch.toLowerCase())).length === 0
                    ? <div style={{ padding: '10px 12px', color: 'var(--muted)', fontSize: 12 }}>No customers found</div>
                    : customers.filter(c => c.name.toLowerCase().includes(custSearch.toLowerCase())).map(c => {
                        const n = allVehicles.filter(v => v.customerId === c.id).length;
                        return (
                          <div key={c.id} onClick={() => { handleCustSelect(c.id); setShowInlineNewCust(false); }}
                            style={{ padding: '9px 12px', cursor: 'pointer', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}
                            onMouseEnter={e => (e.currentTarget.style.background = 'var(--surface-soft)') as unknown as void}
                            onMouseLeave={e => (e.currentTarget.style.background = '') as unknown as void}>
                            <div>
                              <div style={{ fontWeight: 600 }}>{c.name}</div>
                              {c.phone && <div style={{ fontSize: 11, color: 'var(--muted)' }}>{c.phone}</div>}
                            </div>
                            {n > 0 && <span style={{ fontSize: 11, color: 'var(--muted)', background: 'var(--surface-soft)', borderRadius: 10, padding: '2px 7px', flexShrink: 0 }}>{n} vehicle{n !== 1 ? 's' : ''}</span>}
                          </div>
                        );
                      })
                  }
                  {/* ── Add new customer inline ── */}
                  {!showInlineNewCust ? (
                    <button
                      type="button"
                      onClick={() => { setShowInlineNewCust(true); setInlineNewCust({ name: custSearch, phone: '', email: '' }); }}
                      style={{ width: '100%', padding: '10px 12px', background: 'rgba(37,99,235,0.04)', border: 'none', borderTop: '1px solid var(--line)', cursor: 'pointer', textAlign: 'left', fontSize: 13, color: '#2563eb', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}
                      onMouseEnter={e => (e.currentTarget.style.background = 'rgba(37,99,235,0.1)') as unknown as void}
                      onMouseLeave={e => (e.currentTarget.style.background = 'rgba(37,99,235,0.04)') as unknown as void}
                    >
                      <span style={{ fontSize: 16 }}>ï¼‹</span> Add &ldquo;{custSearch}&rdquo; as new customer
                    </button>
                  ) : (
                    <div style={{ padding: '12px', borderTop: '1px solid var(--line)', background: 'rgba(37,99,235,0.03)' }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: '#2563eb', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 8 }}>New Customer</div>
                      <input
                        autoFocus
                        placeholder="Full name *"
                        value={inlineNewCust.name}
                        onChange={e => setInlineNewCust(p => ({ ...p, name: e.target.value }))}
                        style={{ ...inp, marginBottom: 6 }}
                      />
                      <input
                        placeholder="Phone"
                        value={inlineNewCust.phone}
                        onChange={e => setInlineNewCust(p => ({ ...p, phone: e.target.value }))}
                        style={{ ...inp, marginBottom: 6 }}
                      />
                      <input
                        placeholder="Email"
                        value={inlineNewCust.email}
                        onChange={e => setInlineNewCust(p => ({ ...p, email: e.target.value }))}
                        style={{ ...inp, marginBottom: 10 }}
                      />
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          disabled={!inlineNewCust.name.trim() || savingNewCust}
                          onClick={async () => {
                            if (!inlineNewCust.name.trim()) return;
                            setSavingNewCust(true);
                            try {
                              const created = await saveCustomer({ name: inlineNewCust.name.trim(), phone: inlineNewCust.phone, email: inlineNewCust.email, type: 'Individual', address: '', tags: [], followUp: '', portalToken: null });
                              onCustomerCreated(created);
                              handleCustSelect(created.id);
                              setCustSearch('');
                              setShowInlineNewCust(false);
                              setInlineNewCust({ name: '', phone: '', email: '' });
                            } catch (e: unknown) {
                              setErr('Failed to create customer: ' + ((e as {message?: string})?.message ?? String(e)));
                            } finally {
                              setSavingNewCust(false);
                            }
                          }}
                          onMouseEnter={e => { if (!e.currentTarget.disabled) { e.currentTarget.style.background = '#2563eb'; e.currentTarget.style.color = '#fff'; } }}
                          onMouseLeave={e => { if (!e.currentTarget.disabled) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#2563eb'; } }}
                          style={{ flex: 1, padding: '7px', borderRadius: 7, border: '2px solid #2563eb', background: 'transparent', color: '#2563eb', fontSize: 12, fontWeight: 700, cursor: 'pointer', opacity: !inlineNewCust.name.trim() || savingNewCust ? 0.5 : 1, transition: 'background .15s, color .15s' }}
                        >
                          {savingNewCust ? 'Saving…' : 'Create & Assign'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowInlineNewCust(false)}
                          style={{ padding: '8px 12px', borderRadius: 7, border: '1px solid var(--line)', background: 'none', fontSize: 12, cursor: 'pointer', color: 'var(--muted)' }}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* ── Other vehicles for this customer — collapsed by default ── */}
          {custVehicles.length > 0 && (
            <div style={{ marginBottom: 14 }}>
              <button
                type="button"
                onClick={() => setShowOtherVehicles(v => !v)}
                style={{ fontSize: 11, fontWeight: 700, color: '#2196f3', background: 'none', border: '1px solid rgba(33,150,243,0.25)', borderRadius: 6, cursor: 'pointer', padding: '4px 10px', display: 'inline-flex', alignItems: 'center', gap: 5 }}
              >
                🚗 {custVehicles.length} other vehicle{custVehicles.length !== 1 ? 's' : ''} {showOtherVehicles ? '▲' : '▼'}
              </button>
              {showOtherVehicles && (
                <div style={{ marginTop: 6, background: 'rgba(33,150,243,0.04)', border: '1px solid rgba(33,150,243,0.2)', borderRadius: 10, overflow: 'hidden' }}>
                  {custVehicles.map(v => (
                    <div key={v.id} onClick={() => onSwitchVehicle(v)}
                      style={{ padding: '9px 12px', borderBottom: '1px solid rgba(33,150,243,0.1)', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}
                      onMouseEnter={e => (e.currentTarget.style.background = 'rgba(33,150,243,0.07)') as unknown as void}
                      onMouseLeave={e => (e.currentTarget.style.background = '') as unknown as void}>
                      <div>
                        <div style={{ fontWeight: 600 }}>{v.label}</div>
                        <div style={{ fontSize: 11, color: 'var(--muted)' }}>{v.plate || '—'} · {v.vin || 'No VIN'}</div>
                      </div>
                      <span style={{ fontSize: 11, color: '#2196f3', fontWeight: 700, flexShrink: 0 }}>Open →</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* If no other vehicles, offer to add one */}
          {custVehicles.length === 0 && f.customerId && (
            <div style={{ marginBottom: 12, fontSize: 12, color: 'var(--muted)', padding: '6px 10px', background: 'var(--surface-soft)', borderRadius: 7, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Only vehicle on file for this customer</span>
              <button type="button" onClick={() => setShowAddForCust(v => !v)}
                style={{ color: '#2196f3', fontWeight: 700, background: 'none', border: 'none', cursor: 'pointer', fontSize: 12 }}>+ Add another</button>
            </div>
          )}
          {showAddForCust && custVehicles.length === 0 && (
            <div style={{ marginBottom: 14, padding: '10px 12px', background: 'rgba(33,150,243,0.04)', border: '1px solid rgba(33,150,243,0.2)', borderRadius: 8, fontSize: 12, color: 'var(--muted)' }}>
              Close this drawer, then click <strong>+ Add Vehicle</strong> — the customer will be pre-selected and their info auto-filled.
            </div>
          )}
          {/* VIN with scan — placed first so decode populates fields below */}
          <div style={{ marginBottom: 12 }}>
            <span style={{ ...label, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>VIN</span>
              <span style={{ fontSize: 11, fontWeight: 600, color: f.vin?.length === 17 ? '#22c55e' : f.vin?.length > 0 ? '#f59e0b' : 'var(--muted)' }}>{f.vin?.length ?? 0}/17</span>
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <input style={{ ...inp, flex: 1, fontFamily: 'monospace', letterSpacing: '0.06em', textTransform: 'uppercase' }}
                value={f.vin} maxLength={17}
                onChange={e => {
                  const v = e.target.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 17);
                  set('vin', v);
                  if (v.length === 17) { setVinDecodeMsg(''); decodeVin(v); }
                }}
                placeholder="1FTFW1E85PFA24680" />
              {f.vin && (
                <button type="button" title="Copy VIN"
                  onClick={() => { navigator.clipboard.writeText(f.vin); notify('VIN copied!'); }}
                  style={{ padding: '0 12px', borderRadius: 7, border: '1px solid var(--line)', background: 'var(--surface-soft)', cursor: 'pointer', fontSize: 15, flexShrink: 0 }}>
                  ⎘
                </button>
              )}
              <button type="button" title="Scan VIN barcode with camera"
                onClick={startVinScan}
                style={{ padding: '0 12px', borderRadius: 7, border: '1px solid var(--line)', background: 'var(--surface-soft)', cursor: 'pointer', fontSize: 18, flexShrink: 0 }}>
                📷
              </button>
            </div>
            {vinDecoding && <div style={{ marginTop: 4, fontSize: 11, color: '#3b82f6' }}>⏳ Decoding VIN…</div>}
            {vinDecodeMsg && <div style={{ marginTop: 4, fontSize: 11, color: vinDecodeMsg.startsWith('✓') ? '#22c55e' : '#ef4444', fontWeight: 600 }}>{vinDecodeMsg}</div>}
            {/* hidden file input for photo fallback */}
            <input ref={vinFileRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={handleVinFileUpload} />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }}>
            <div>
              <span style={label}>Year</span>
              <select style={inp} value={f.year ?? ''} onChange={e => set('year', e.target.value)}>
                <option value="">— Select —</option>
                {Array.from({ length: new Date().getFullYear() - 1949 + 1 }, (_, i) => new Date().getFullYear() + 1 - i).map(y => (
                  <option key={y} value={String(y)}>{y}</option>
                ))}
              </select>
            </div>
            <div>
              <span style={label}>Make</span>
              <input list="vd-makes" style={inp} value={f.make ?? ''} onChange={e => set('make', e.target.value)} placeholder="e.g. Toyota" />
              <datalist id="vd-makes">
                {['Acura','Alfa Romeo','Aston Martin','Audi','Bentley','BMW','Bugatti','Buick','Cadillac','Chevrolet','Chrysler','Citroën','Dacia','Dodge','Ferrari','Fiat','Ford','Genesis','GMC','Honda','Hyundai','Infiniti','Jaguar','Jeep','Kia','Lamborghini','Land Rover','Lexus','Lincoln','Lotus','Maserati','Mazda','McLaren','Mercedes-Benz','Mini','Mitsubishi','Nissan','Peugeot','Porsche','RAM','Renault','Rolls-Royce','Subaru','Suzuki','Tesla','Toyota','Volkswagen','Volvo'].map(m => <option key={m} value={m} />)}
              </datalist>
            </div>
            <div>
              <span style={label}>Model</span>
              <input list="vd-models" style={inp} value={f.model ?? ''} onChange={e => set('model', e.target.value)} placeholder="e.g. Camry" />
              <datalist id="vd-models">
                {(CAR_MODELS[f.make ?? ''] ?? []).map(m => <option key={m} value={m} />)}
              </datalist>
            </div>
            <div>
              <span style={label}>Fuel Type</span>
              <select style={inp} value={f.fuelType ?? ''} onChange={e => set('fuelType', e.target.value)}>
                <option value="">— Select —</option>
                {['Petrol','Diesel','Hybrid','EV','CNG','LPG'].map(ft => <option key={ft} value={ft}>{ft}</option>)}
              </select>
            </div>
            <div><span style={label}>Plate</span><input style={inp} value={f.plate} onChange={e => set('plate', e.target.value)} /></div>
            <div><span style={label}>Mileage</span><input style={inp} value={f.mileage} onChange={e => set('mileage', e.target.value)} /></div>
          </div>

          {/* VIN camera scan modal */}
          {showVinScan && (
            <div onClick={e => { if (e.target === e.currentTarget) stopVinScan(); }} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.85)', zIndex: 2000, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16 }}>
              <div style={{ color: '#fff', fontSize: 14, fontWeight: 600 }}>Point camera at VIN barcode</div>
              <video ref={vinScanVideoRef} playsInline muted style={{ width: '90vw', maxWidth: 480, borderRadius: 12, border: '2px solid #22c55e' }} />
              <div style={{ color: 'rgba(255,255,255,0.6)', fontSize: 12 }}>Scanning automatically…</div>
              <button onClick={stopVinScan}
                onMouseEnter={e => { e.currentTarget.style.background = '#ef4444'; e.currentTarget.style.color = '#fff'; }}
                onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#ef4444'; }}
                style={{ padding: '10px 28px', borderRadius: 999, border: '2px solid #ef4444', background: 'transparent', color: '#ef4444', fontWeight: 700, fontSize: 14, cursor: 'pointer', transition: 'background .15s, color .15s' }}>Cancel</button>
            </div>
          )}
          {row('Engine', <input style={inp} value={f.engine} onChange={e => set('engine', e.target.value)} />)}
          {row('Transmission', <input style={inp} value={f.transmission} onChange={e => set('transmission', e.target.value)} />)}
          {row('Status', (
            <select style={{ ...inp }} value={f.status} onChange={e => set('status', e.target.value)}>
              {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          ))}
          {row('Date Received', <input type="date" style={inp} value={f.dateReceived ?? ''} onChange={e => set('dateReceived', e.target.value || null)} />)}

          {/* Vehicle data quality.
              Placed at the foot of the identity column because that is what it
              is about — VIN, make, model, engine, fuel type sit directly above
              it. Costs no provider call to render: the GET behind it reads the
              vehicle, the stored mapping and the persistent cache only. */}
          <div style={{ marginTop: 16 }}>
            <VehicleQualityPanel
              shopId={drawerShopId}
              vehicleId={vehicle.id}
              onApplied={syncEnrichedFields}
            />
          </div>

          </div>{/* end left column */}
          <div>{/* ── RIGHT: Service Record ── */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <div className="section-label" style={{ marginBottom: 0 }}>Service Record</div>
            <button
              type="button"
              onClick={() => pullFromRO(false)}
              disabled={pulling}
              title="Pull latest data from linked Repair Order"
              style={{ fontSize: 11, fontWeight: 700, color: '#2563eb', background: 'rgba(37,99,235,0.07)', border: '1px solid rgba(37,99,235,0.25)', borderRadius: 7, padding: '3px 10px', cursor: pulling ? 'not-allowed' : 'pointer', opacity: pulling ? 0.6 : 1 }}
            >
              {pulling ? '⏳ Pulling…' : '🔄 Pull from RO'}
            </button>
          </div>
          {pulledFrom && (
            <div style={{ marginBottom: 10, padding: '6px 10px', background: 'rgba(37,99,235,0.06)', border: '1px solid rgba(37,99,235,0.2)', borderRadius: 7, fontSize: 11, color: '#2563eb', fontWeight: 600 }}>
              ✓ Fields populated from {pulledFrom} — review and save to confirm.
            </div>
          )}

          {/* Assigned Tech multi-select dropdown */}
          <div style={{ marginBottom: 12 }}>
            <span style={label}>Assigned Tech(s)</span>
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                onClick={() => setTechDropdownOpen(o => !o)}
                style={{ ...inp, textAlign: 'left', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', minHeight: 36 }}
              >
                <span style={{ color: f.assignedTech ? 'var(--text)' : 'var(--muted)', fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                  {f.assignedTech || 'Select technicians…'}
                </span>
                <span style={{ fontSize: 10, opacity: 0.5, flexShrink: 0, marginLeft: 6 }}>{techDropdownOpen ? '▲' : '▼'}</span>
              </button>
              {techDropdownOpen && (
                <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 300, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.18)', maxHeight: 220, overflowY: 'auto', marginTop: 2 }}>
                  {technicians.length === 0 && (
                    <div style={{ padding: '10px 12px', fontSize: 12, color: 'var(--muted)' }}>No technicians found — add them in the Employees module.</div>
                  )}
                  {uniqueTechsByPerson(technicians).map(tech => {
                    const selected = (f.assignedTech ?? '').split(';').map(s => s.trim()).filter(Boolean).includes(tech.name);
                    const c = techColor(tech.name);
                    return (
                      <div
                        key={tech.id}
                        onClick={() => {
                          const current = (f.assignedTech ?? '').split(';').map(s => s.trim()).filter(Boolean);
                          const next = selected ? current.filter(n => n !== tech.name) : [...current, tech.name];
                          set('assignedTech', next.join('; '));
                        }}
                        style={{ padding: '9px 12px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 10, borderBottom: '1px solid var(--line)', background: selected ? c.bg : 'transparent', transition: 'background .1s' }}
                        onMouseEnter={e => { if (!selected) e.currentTarget.style.background = 'var(--surface-soft)'; }}
                        onMouseLeave={e => { if (!selected) e.currentTarget.style.background = 'transparent'; }}
                      >
                        <span style={{ width: 16, height: 16, borderRadius: 4, border: `2px solid ${selected ? c.color : 'var(--line)'}`, background: selected ? c.color : 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontSize: 10, color: '#fff', fontWeight: 800 }}>
                          {selected ? '✓' : ''}
                        </span>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontWeight: 600, fontSize: 13, color: selected ? c.color : 'var(--text)' }}>{tech.name}</div>
                          <div style={{ fontSize: 11, color: 'var(--muted)' }}>{tech.role}</div>
                        </div>
                        {selected && <span style={{ background: c.bg, color: c.color, border: `1px solid ${c.border}`, borderRadius: 20, padding: '1px 7px', fontSize: 10, fontWeight: 700 }}>Selected</span>}
                      </div>
                    );
                  })}
                  {f.assignedTech && (
                    <div
                      onClick={() => { set('assignedTech', ''); setTechDropdownOpen(false); }}
                      style={{ padding: '8px 12px', cursor: 'pointer', fontSize: 12, color: '#dc2626', fontWeight: 600, textAlign: 'center', borderTop: '1px solid var(--line)' }}>
                      ✕ Clear selection
                    </div>
                  )}
                </div>
              )}
            </div>
            {/* Selected tech chips */}
            {f.assignedTech && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 6 }}>
                {f.assignedTech.split(';').map(t => t.trim()).filter(Boolean).map(t => {
                  const c = techColor(t);
                  return (
                    <span key={t} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: c.bg, color: c.color, border: `1px solid ${c.border}`, borderRadius: 20, padding: '2px 8px', fontSize: 11, fontWeight: 600 }}>
                      {t}
                      <button onClick={() => { const next = f.assignedTech.split(';').map(s => s.trim()).filter(s => s && s !== t); set('assignedTech', next.join('; ')); }}
                        style={{ background: 'none', border: 'none', cursor: 'pointer', color: c.color, fontSize: 12, padding: 0, lineHeight: 1, fontWeight: 800 }}>×</button>
                    </span>
                  );
                })}
              </div>
            )}
          </div>
          {row('Issues / Work Needed', <textarea style={{ ...inp, minHeight: 70, resize: 'vertical' }} value={f.issues} onChange={e => set('issues', e.target.value)} />)}
          {row('Damage at Intake', <textarea style={{ ...inp, minHeight: 60, resize: 'vertical' }} value={f.damageIntake} onChange={e => set('damageIntake', e.target.value)} />)}
          {row('Parts Needed', <textarea style={{ ...inp, minHeight: 55, resize: 'vertical' }} value={f.partsNeeded} onChange={e => set('partsNeeded', e.target.value)} />)}
          {row('Parts Exchanged', <textarea style={{ ...inp, minHeight: 55, resize: 'vertical' }} value={f.partsExchanged} onChange={e => set('partsExchanged', e.target.value)} />)}
          {row('Flat Rate (LAK)', <input type="number" style={inp} value={f.flatRateLak ?? ''} onChange={e => set('flatRateLak', e.target.value ? Number(e.target.value) : null)} />)}
          {row('Tech Pay Notes', <input style={inp} value={f.techPayEntries} onChange={e => set('techPayEntries', e.target.value)} />)}
          {/* Recommended Service / Notes — hide for pending statuses; show read-only for Returned Job if note exists */}
          {f.status === 'Returned Job' && f.recommendation ? (
            <div style={{ marginBottom: 12 }}>
              <span className="section-label" style={{ display: 'block', marginBottom: 4 }}>Recommended Service / Notes</span>
              <pre style={{ margin: 0, padding: '8px 12px', background: '#fef9c3', border: '1px solid #fde68a', borderRadius: 8, fontFamily: 'inherit', fontSize: 12, color: '#78350f', whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>{f.recommendation}</pre>
            </div>
          ) : !['Pending', 'Pending Approval', 'Pending Parts', 'Returned Job'].includes(f.status) &&
            row('Recommended Service / Notes', <textarea style={{ ...inp, minHeight: 70, resize: 'vertical' }} value={f.recommendation} onChange={e => set('recommendation', e.target.value)} placeholder="e.g. Oil change due at 50k" />)
          }

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20 }}>
            <input type="checkbox" id="issues-resolved" checked={f.issuesResolved} onChange={e => set('issuesResolved', e.target.checked)} style={{ width: 16, height: 16, cursor: 'pointer' }} />
            <label htmlFor="issues-resolved" style={{ fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>Issues Resolved</label>
          </div>
          </div>{/* end right column */}
          </div>{/* end two-column grid */}
        </div>

        {/* SI-10: Vehicle Intelligence Panel — additive, guarded, isolated */}
        {showVehicleIntelligence && vehicle.id && (
          <div style={{ padding: '0 20px 16px' }}>
            <VehicleIntelligenceErrorBoundary>
              <VehicleIntelligencePanel vehicleId={vehicle.id} />
            </VehicleIntelligenceErrorBoundary>
          </div>
        )}

        {/* Diagnostics Panel — OBD-II scans pushed from the shop's scanner.
            Additive, flag-gated, read-only, isolated. */}
        {showDiagnostics && vehicle.id && (
          <div style={{ padding: '0 20px 16px' }}>
            <VehicleDiagnosticsPanel vehicleId={vehicle.id} />
          </div>
        )}

        {/* Save footer */}
        <div style={{ padding: '12px 20px', borderTop: '1px solid var(--line)', flexShrink: 0, display: 'flex', gap: 8 }}>
          <button onClick={onClose} style={{ flex: 1, padding: '10px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-soft)', cursor: 'pointer', fontSize: 13 }}>Cancel</button>
          <button onClick={handleSave} disabled={saving}
            onMouseEnter={e => { if (!saving) { e.currentTarget.style.background = 'var(--accent,#cc0000)'; e.currentTarget.style.color = '#fff'; } }}
            onMouseLeave={e => { if (!saving) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--accent,#cc0000)'; } }}
            style={{ flex: 2, padding: '10px', borderRadius: 999, border: '2px solid var(--accent,#cc0000)', background: 'transparent', color: 'var(--accent,#cc0000)', fontWeight: 700, fontSize: 13, cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.7 : 1, transition: 'background .15s, color .15s' }}>
            {saving ? 'Saving…' : '✓ Save Changes'}
          </button>
        </div>
      </div>
      </div>
    </>
  );
}

// ── Main View ───────────────────────────────────────────────────
export function VehiclesView() {
  const dispatch = useAppDispatch();
  const intentIntake = useFeatureFlag('intent_intake');
  // Set after a NEW vehicle is saved: offer what happens next (features/intake/IntakePanel.tsx).
  const [intakeVehicle, setIntakeVehicle] = useState<VehicleRecord | null>(null);
  const { shops, currentShop, role } = useShop();
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [technicians, setTechnicians] = useState<Technician[]>([]);
  const [showAddCustomer, setShowAddCustomer] = useState(false);
  const [newCust, setNewCust] = useState({ name: '', phone: '', email: '', type: 'Individual' });
  const [custSearch, setCustSearch] = useState('');
  const [savingCust, setSavingCust] = useState(false);
  const [custVehicles, setCustVehicles] = useState<VehicleRecord[]>([]); // vehicles for selected customer in add form
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [vinError, setVinError] = useState('');
  const [formVinMsg, setFormVinMsg] = useState('');
  const [toast, setToast] = useState('');

  async function decodeVinForForm(vin: string) {
    if (vin.length !== 17) return;
    setFormVinMsg('⏳ Decoding…');
    try {
      const res = await fetch(`https://vpic.nhtsa.dot.gov/api/vehicles/decodevin/${vin}?format=json`);
      const json = await res.json();
      const get = (v: string) => (json.Results as {Variable: string; Value: string | null}[])
        .find(r => r.Variable === v)?.Value || '';
      const year = get('Model Year');
      const make = get('Make');
      const model = get('Model');
      if (!year && !make && !model) { setFormVinMsg('VIN not found in NHTSA database.'); return; }
      const makeFmt = make ? make.charAt(0) + make.slice(1).toLowerCase() : '';
      setForm(prev => ({
        ...prev,
        label: prev.label ? prev.label : `${year} ${makeFmt}${model ? ' ' + model : ''}`.trim(),
      }));
      setFormVinMsg(`✓ ${year} ${makeFmt} ${model}`.trim());
    } catch { setFormVinMsg('Decode failed — check connection.'); }
  }
  const [galleryVehicle, setGalleryVehicle] = useState<VehicleRecord | null>(null);
  const [drawerVehicle, setDrawerVehicle] = useState<VehicleRecord | null>(null);
  const [transferTarget, setTransferTarget] = useState<VehicleRecord | null>(null);
  const [transferring, setTransferring] = useState(false);
  const [returnModalVehicle, setReturnModalVehicle] = useState<VehicleRecord | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string[]>>({});
  /**
   * Per-vehicle request counter for the thumbnail fetches.
   *
   * These are fired one-per-vehicle from the load effect and can land in any
   * order, long after the user has uploaded or deleted a photo in the drawer
   * or the gallery. Only the newest request for a vehicle may write its
   * thumbnails; anything that adds or removes a photo bumps the counter so the
   * older answer is discarded rather than overwriting the newer truth.
   */
  const thumbRequests = useRef<Record<string, number>>({});
  const bumpThumbRequest = useCallback((vehicleId: string) => {
    const next = (thumbRequests.current[vehicleId] ?? 0) + 1;
    thumbRequests.current[vehicleId] = next;
    return next;
  }, []);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [enableVehiclePhotos, setEnableVehiclePhotos] = useState(true);
  const [enableVehicleEdit, setEnableVehicleEdit] = useState(true);
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('All');
  // Both locations are mirrored into one list, so a report over "the shop"
  // silently meant "both shops". '' = all locations, preserving the old default.
  const [shopFilter, setShopFilter] = useState('');
  const [monthFilter, setMonthFilter] = useState(0); // 0 = every month, 1-12 = that month, -1 = custom date range
  const [yearFilter, setYearFilter] = useState(new Date().getFullYear());
  // monthFilter === -1: these two days, both included in full (YYYY-MM-DD). Either
  // may be left empty for "from X onwards" / "up to X".
  const [completedFrom, setCompletedFrom] = useState('');
  const [completedTo, setCompletedTo] = useState('');
  // COMPLETED IN, as a filter: a month, a custom range, or none. `completedActive`
  // is what the rest of the screen asks ("is a completed-in search on?").
  const completedFilter = buildCompletedFilter(monthFilter, yearFilter, completedFrom, completedTo);
  const completedActive = completedFilter.kind !== 'any';
  const completedBackwards = isBackwardsCompletedRange(completedFilter);
  // RECEIVED IN: vehicles by the date they were taken in (their Date received).
  // 0 = any month. Independent of COMPLETED IN; set both to narrow to cars
  // received in one month and completed in another.
  const [receivedMonth, setReceivedMonth] = useState(0);
  const [receivedYear, setReceivedYear] = useState(new Date().getFullYear());
  // receivedMonth === -1 means "Custom date range": these two days (inclusive,
  // YYYY-MM-DD). One may be left empty for "from X onwards" / "up to X".
  const [receivedFrom, setReceivedFrom] = useState('');
  const [receivedTo, setReceivedTo] = useState('');
  // Jobs actually completed in the selected month (signed-off repair orders and
  // the closed-job archive). This, not the vehicle's own status flag, decides
  // what "completed in <month>" means. null = not loaded / failed.
  const [monthJobs, setMonthJobs] = useState<CompletedJob[] | null>(null);
  const [monthJobsError, setMonthJobsError] = useState('');
  const monthJobsReq = useRef(0);
  // Repair orders that are open right now. In the live view (no month chosen) the
  // In Progress / Pending Approval / Pending Parts chips follow these, not the
  // vehicle's hand-set status. null = not loaded or failed (flags are used then).
  const [openJobs, setOpenJobs] = useState<OpenJob[] | null>(null);
  const [openJobsError, setOpenJobsError] = useState('');
  const [search, setSearch] = useState('');
  const [customerFilter, setCustomerFilter] = useState(''); // customer ID to filter by
  const [custFilterSearch, setCustFilterSearch] = useState('');
  const [showCustFilterDrop, setShowCustFilterDrop] = useState(false);
  const [kanbanDragId, setKanbanDragId] = useState<string | null>(null);
  const [kanbanDragOver, setKanbanDragOver] = useState<string | null>(null);

  useEffect(() => {
    // No month or range chosen: nothing to look up, and the live list is unaffected.
    const period = completedPeriod(buildCompletedFilter(monthFilter, yearFilter, completedFrom, completedTo));
    if (!period) { setMonthJobs(null); setMonthJobsError(''); return; }
    if (!currentShop?.id) return;
    const req = ++monthJobsReq.current;
    setMonthJobs(null);
    setMonthJobsError('');
    fetchCompletedWork(period.startIso, period.endIso, shopFilter ? [shopFilter] : undefined)
      .then(jobs => { if (req === monthJobsReq.current) setMonthJobs(jobs); })
      .catch(e => {
        if (req !== monthJobsReq.current) return;
        setMonthJobs([]);
        setMonthJobsError(e instanceof Error ? e.message : 'Could not load completed jobs.');
      });
  }, [monthFilter, yearFilter, completedFrom, completedTo, shopFilter, currentShop?.id]);

  useEffect(() => {
    fetchShopSettings().then(s => {
      setEnableVehiclePhotos(s.enableVehiclePhotos ?? true);
      setEnableVehicleEdit(s.enableVehicleEdit ?? true);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    // Wait until useShop has resolved the current shop so getShopIds() returns correct IDs
    if (!currentShop?.id) return;

    setLoading(true);
    // Fetch technicians independently so a failure there never blocks vehicles/customers
    fetchTechnicians(true).then(setTechnicians).catch(() => {});

    // Independent of vehicles/customers: a failure here must never block them.
    fetchOpenWork()
      .then(jobs => { setOpenJobs(jobs); setOpenJobsError(''); })
      .catch(e => { setOpenJobs(null); setOpenJobsError(e instanceof Error ? e.message : 'Could not load open repair orders.'); });

    Promise.all([fetchVehicles(), fetchCustomers()])
      .then(([v, c]) => {
        setVehicles(v as VehicleRecord[]);
        setCustomers(c);
        v.forEach(vehicle => {
          const mine = bumpThumbRequest(vehicle.id);
          fetchVehicleImages(vehicle.id).then(imgs => {
            // A response that was overtaken — by a newer load, or by an upload
            // in the drawer — is dropped. Painting it would put the pre-upload
            // list back on screen, which reads as the new photo vanishing.
            if (thumbRequests.current[vehicle.id] !== mine) return;
            // Apply saved photo order so list thumbnail matches carousel first photo
            if (vehicle.imageIds?.length) {
              const order = vehicle.imageIds;
              imgs.sort((a, b) => {
                const ai = order.indexOf(a.id), bi = order.indexOf(b.id);
                if (ai === -1 && bi === -1) return 0;
                if (ai === -1) return 1; if (bi === -1) return -1;
                return ai - bi;
              });
            }
            const urls = imgs.slice(0, 5).map(vehicleImageRef).filter(Boolean);
            if (urls.length > 0) setThumbs(prev => ({ ...prev, [vehicle.id]: urls }));
          }).catch(() => {});
        });
      })
      .catch(err => setError('Load error: ' + (err?.message || '')))
      .finally(() => setLoading(false));
  }, [currentShop?.id, bumpThumbRequest]);

  // Deep-link: open a specific vehicle drawer from global search or other modules
  useEffect(() => {
    function handleOpenVehicle(e: Event) {
      const { vehicleId } = (e as CustomEvent).detail ?? {};
      if (!vehicleId) return;
      setVehicles(current => {
        const found = current.find(v => v.id === vehicleId);
        if (found) setDrawerVehicle(found);
        return current;
      });
    }
    window.addEventListener('open-vehicle', handleOpenVehicle);
    return () => window.removeEventListener('open-vehicle', handleOpenVehicle);
  }, []);

  function notify(msg: string) { setToast(msg); setTimeout(() => setToast(''), 3000); }

  async function handleKanbanMove(vehicleId: string, newStatus: string) {
    const v = vehicles.find(x => x.id === vehicleId);
    if (!v || liveStatusOf(v) === newStatus) return;
    // The in-shop columns follow the open repair orders, and a move only writes the
    // vehicle's own flag. Refuse a move that would not stick, saying why, rather
    // than letting the card jump back (lib/vehicles/liveStatus.ts).
    if (openJobs !== null) {
      const check = kanbanMoveCheck(newStatus, (openJobsOfVehicle.get(v.id)?.length ?? 0) > 0);
      if (!check.allowed) { notify(check.reason ?? 'That move is not allowed.'); return; }
    }
    try {
      await updateVehicle(v.id, {
        customerId: v.customerId, vin: v.vin, label: v.label, trim: v.trim,
        engine: v.engine, transmission: v.transmission, mileage: v.mileage,
        plate: v.plate, status: newStatus, recommendation: v.recommendation,
      });
      setVehicles(prev => prev.map(x => x.id === vehicleId ? { ...x, status: newStatus } : x));
      notify(`${v.label} → ${newStatus}`);
    } catch { notify('Status update failed'); }
  }

  async function handleDeleteVehicle(v: VehicleRecord) {
    if (!confirm(`Delete ${v.label}? This cannot be undone.`)) return;
    try {
      await deleteVehicle(v.id);
      setVehicles(prev => prev.filter(x => x.id !== v.id));
      notify(`${v.label} deleted.`);
    } catch (err) { setError('Delete failed: ' + (err instanceof Error ? err.message : (err as {message?: string})?.message ?? String(err))); }
  }

  async function handleTransfer(toShopId: string) {
    if (!transferTarget) return;
    setTransferring(true);
    try {
      await transferVehicle(transferTarget.id, toShopId);
      setVehicles(prev => prev.filter(x => x.id !== transferTarget.id));
      const toName = shops.find(s => s.id === toShopId)?.name ?? 'other location';
      notify(`${transferTarget.label} transferred to ${toName}.`);
      setTransferTarget(null);
    } catch (err) { setError('Transfer failed: ' + (err instanceof Error ? err.message : (err as {message?: string})?.message ?? String(err))); }
    finally { setTransferring(false); }
  }

  function handleCustomerSelect(customerId: string) {
    setCustSearch('');
    setShowAddCustomer(false);
    if (!customerId) { setForm(f => ({ ...f, customerId: '' })); setCustVehicles([]); return; }
    const cvs = vehicles.filter(v => v.customerId === customerId)
      .sort((a, b) => (b.dateReceived ?? '').localeCompare(a.dateReceived ?? ''));
    setCustVehicles(cvs);
    if (cvs.length === 1) {
      // Only one car — auto-fill immediately
      applyVehicleTemplate(customerId, cvs[0]);
    } else {
      // Multiple cars — set customer only, let user pick which car to pre-fill from
      setForm(f => ({ ...f, customerId, label: '', vin: '', trim: '', engine: '', transmission: '', plate: '' }));
    }
  }

  function applyVehicleTemplate(customerId: string, v: VehicleRecord) {
    setForm(f => ({
      ...f,
      customerId,
      label:        v.label,
      vin:          v.vin,
      trim:         v.trim,
      engine:       v.engine,
      transmission: v.transmission,
      plate:        v.plate,
    }));
  }

  async function handleAddCustomer() {
    if (!newCust.name.trim()) return;
    setSavingCust(true);
    try {
      const created = await saveCustomer({ name: newCust.name.trim(), phone: newCust.phone, email: newCust.email, type: newCust.type, address: '', tags: [], followUp: '', portalToken: null });
      setCustomers(prev => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
      handleCustomerSelect(created.id);
      setShowAddCustomer(false);
      setNewCust({ name: '', phone: '', email: '', type: 'Individual' });
      notify(`Customer "${created.name}" created and selected.`);
    } catch (err) { notify('Failed to create customer: ' + (err instanceof Error ? err.message : (err as {message?: string})?.message ?? String(err))); }
    finally { setSavingCust(false); }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (form.vin.trim()) {
      const vin = form.vin.trim().toUpperCase();
      if (vin.length !== 17) { setVinError(`VIN must be exactly 17 characters (you entered ${vin.length}).`); setSaving(false); return; }
      if (!/^[A-HJ-NPR-Z0-9]{17}$/i.test(vin)) { setVinError('VIN can only contain letters and numbers (I, O, Q are not valid).'); setSaving(false); return; }
    }
    setVinError('');
    setSaving(true);
    try {
      if (editingId) {
        const updated = await updateVehicle(editingId, form);
        setVehicles(prev => prev.map(v => v.id === editingId ? { ...v, ...updated } : v));
        notify(`${updated.label} updated.`);
      } else {
        const newVehicle = await saveVehicle(form);
        setVehicles(prev => [{ ...newVehicle } as VehicleRecord, ...prev]);
        notify(`${newVehicle.label} saved.`);
        // Offer the next step. Never automatic: nothing is created until
        // staff choose, and an edit never triggers it.
        if (intentIntake && newVehicle.customerId) setIntakeVehicle(newVehicle as VehicleRecord);
      }
      setForm(EMPTY_FORM);
      setShowForm(false);
      setEditingId(null);
    } catch (err: unknown) {
      const limitInfo = parseFreeTierLimitError(err);
      if (limitInfo) {
        notify(freeTierLimitMessage(limitInfo));
      } else {
        notify('Save failed: ' + (err instanceof Error ? err.message : (err as {message?: string})?.message ?? String(err)));
      }
    } finally { setSaving(false); }
  }

  function field(key: keyof typeof EMPTY_FORM, label: string, placeholder = '') {
    return (
      <div className="login-field">
        <label>{label}</label>
        <input value={form[key]} onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))} placeholder={placeholder} />
      </div>
    );
  }

  // Filtered + searched list
  const STATUS_FILTERS: StatusFilter[] = ['All', 'In Progress', 'Pending Approval', 'Pending Parts', 'Completed', 'Returned Job', 'Pending', 'Active', 'No open jobs', 'Archived'];
  const custNameMap = Object.fromEntries(customers.map(c => [c.id, c.name]));

  /**
   * The month rule lives in lib/vehicles/reportMonth.ts so it can be tested by
   * running it. It shipped wrong once and the test defending it matched source
   * text, not behaviour — which is precisely why nothing caught it.
   */
  const isCompleted = (v: VehicleRecord) => isCompletedStatus(v.status);
  const inSelectedMonth = (v: VehicleRecord) =>
    matchesReportPeriod(v, completedPeriod(completedFilter));

  /**
   * Which vehicles had work COMPLETED in the selected month, from the jobs
   * themselves (lib/vehicles/completedWork.ts). Signing off a repair order does
   * not change a vehicle's own status, so relying on that flag alone returned
   * one car for a month in which many jobs were finished.
   */
  // Match against the vehicles in the chosen location only, so a name used in the
  // other location does not make a job look ambiguous here.
  const jobVehicles = shopFilter ? vehicles.filter(v => v.shopId === shopFilter) : vehicles;
  const completedJobsByVehicle = jobsByVehicle(jobVehicles, monthJobs ?? []);
  // The month's completed jobs no single vehicle could be attached to. They are
  // listed under the table rather than hidden, and still count in Reports.
  const unlinked = monthJobs ? unlinkedJobs(jobVehicles, monthJobs) : [];
  const unmatchedJobCount = unlinked.length;

  /**
   * The status a vehicle is shown and counted under. In a "completed in <month>"
   * search, a vehicle with a job completed that month is Completed for the
   * purposes of that search, even if its own flag has since moved on (a car back
   * in the shop shows In Progress). Without this the chips contradicted the
   * search: "Completed in September" showed In Progress 1 and Active 1.
   * Archived stays Archived. Its own current status is still shown beside it.
   */
  // Open repair orders per vehicle, for the live view.
  const openJobsOfVehicle = openJobsByVehicle(jobVehicles, openJobs ?? []);
  // Open repair orders no single vehicle could be attached to: listed, not hidden.
  const unlinkedOpen = openJobs ? unlinkedByVehicle(jobVehicles, openJobs) : [];

  /**
   * LIVE view (no month): the in-shop chips follow the open repair orders, since
   * the vehicle's flag is set by hand and drifts (see lib/vehicles/liveStatus.ts).
   * MONTH view: a vehicle with a job completed that month is Completed.
   * While open repair orders are still loading, or if they failed to load, the
   * flag is used so the board never blanks or wrongly demotes cars.
   */
  const liveStatusOf = (v: VehicleRecord): string =>
    openJobs === null ? v.status : liveStatus(v.status, openJobsOfVehicle.get(v.id));
  const statusOf = (v: VehicleRecord): string =>
    completedActive ? effectiveStatus(v.status, true, completedJobsByVehicle.has(v.id)) : liveStatusOf(v);
  // Who is on the car: its open work's technicians (repair order + job card),
  // else its own Assigned Tech(s). Staff assign on the repair order or job card,
  // which never updates the vehicle's own field (lib/vehicles/liveStatus.ts).
  const techsOf = (v: VehicleRecord): string[] => liveTechnicians(v.assignedTech, openJobsOfVehicle.get(v.id));

  // RECEIVED IN: a month, or a custom date range, applied to each vehicle's Date received.
  const receivedFilter = buildReceivedFilter(receivedMonth, receivedYear, receivedFrom, receivedTo);
  const receivedActive = receivedFilter.kind !== 'any';
  const receivedBackwards = isBackwardsRange(receivedFilter);

  const scoped = vehicles.filter(v => {
    if (shopFilter && v.shopId !== shopFilter) return false;
    /**
     * A month selection means COMPLETED IN that month, which is what the
     * control above it says.
     *
     * This used to narrow only completed vehicles and let every open job
     * through whatever its date, so that live work stayed visible. Reported
     * from production: selecting August returned cars received in March and
     * July, sitting at In Progress and Pending Approval. The control was
     * labelled "COMPLETED IN" and was not doing that, and a filter that does
     * not filter reads as broken — which is exactly how it was reported.
     *
     * The floor view is not lost. It is the DEFAULT: "Any month" is the
     * starting state and shows everything. Choosing a month is an explicit
     * reporting action, and clearing it restores the live list.
     *
     * A vehicle that has not been completed was not completed in any month,
     * so it cannot match — the check is on the whole predicate, not just the
     * date.
     */
    // Completed in the month if a job for it was completed then (the real
    // record), or, for older work that has no job record, its own status flag
    // and completion date. A vehicle with neither was completed in no month.
    if (completedActive && !(completedJobsByVehicle.has(v.id) || (isCompleted(v) && inSelectedMonth(v)))) return false;
    // Received in the chosen month (the intake date). A vehicle with no received
    // date is in no month; the screen says how many there are.
    if (receivedActive && !matchesReceived(v.dateReceived, receivedFilter)) return false;
    return true;
  });

  const filtered = scoped.filter(v => {
    // Archived vehicles hidden from "All" — must use Archived filter to see them
    if (statusFilter === 'All' && v.status === 'Archived') return false;
    const matchStatus = statusFilter === 'All' || statusOf(v) === statusFilter;
    if (customerFilter && v.customerId !== customerFilter) return false;
    const q = search.toLowerCase();
    const custName = custNameMap[v.customerId] ?? '';
    const matchSearch = !q || [v.label, v.make, v.model, v.vin, v.plate, techsOf(v).join('; '), v.issues, custName].some(f => f?.toLowerCase().includes(q));
    return matchStatus && matchSearch;
  })
    // Newest arrival first — the car that just came in is the one staff are
    // looking for. Vehicles with no Date received go last; ties keep name order.
    .sort((a, b) => {
      if (!a.dateReceived || !b.dateReceived) return a.dateReceived ? -1 : b.dateReceived ? 1 : 0;
      return b.dateReceived.slice(0, 10).localeCompare(a.dateReceived.slice(0, 10));
    });

  // Counts follow the same scope as the list. Chips that disagreed with the
  // rows beneath them are what made the numbers untrustworthy in the first place.
  const counts: Record<string, number> = { All: scoped.filter(v => v.status !== 'Archived').length };
  scoped.forEach(v => { const s = statusOf(v); counts[s] = (counts[s] ?? 0) + 1; });

  // Dated by arrival only when nothing better exists: no completion stamp AND no
  // completed job found for it this month.
  const completedMissingDate = scoped.filter(v => isCompleted(v) && !v.completedAt && !completedJobsByVehicle.has(v.id)).length;

  /** The date shown in the Completed column: the job's sign-off, else the vehicle's own stamp. */
  const completionDateFor = (v: VehicleRecord): { iso: string; viaJob: boolean } | null => {
    const job = latestCompletion(completedJobsByVehicle.get(v.id));
    if (job) return { iso: job.closedAt, viaJob: true };
    if (v.completedAt) return { iso: v.completedAt, viaJob: false };
    return null;
  };

  // Vehicles in the chosen location with no Date received: no month can include them.
  const noReceivedDateCount = vehicles.filter(v => (!shopFilter || v.shopId === shopFilter) && !v.dateReceived).length;

  /** Download the vehicles on screen (after every filter) as a CSV. VIN is not included. */
  function exportVehiclesCsv() {
    const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
    const rows = vehicleListCsv(
      filtered.map(v => {
        const done = completionDateFor(v);
        return {
          label: v.label,
          customer: custNameMap[v.customerId] ?? '',
          yearMakeModel: [v.year, v.make, v.model].filter(Boolean).join(' '),
          plate: v.plate,
          status: statusOf(v),
          assignedTech: techsOf(v).join('; '),
          received: v.dateReceived ? v.dateReceived.slice(0, 10) : '',
          completed: done ? todayIsoDate(new Date(done.iso)) : '',
        };
      }),
      completedActive,
    );
    const csv = rows.map(r => r.map(c => `"${c}"`).join(',')).join('\n');
    const parts = [
      receivedActive ? `Received-${describeReceived(receivedFilter).replace(/\s+/g, '-')}` : '',
      completedActive ? `Completed-${describeCompleted(completedFilter).replace(/\s+/g, '-')}` : '',
    ].filter(Boolean).join('_') || 'All';
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Vehicles_${parts}_${todayIsoDate()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify(`${a.download} downloaded.`);
  }

  return (
    <>
      {toast && <div className="toast toast-visible">{toast}</div>}

      {/* ── Return Job Modal ── */}
      {returnModalVehicle && (
        <ReturnJobModal
          vehicle={returnModalVehicle}
          onCancel={() => setReturnModalVehicle(null)}
          onConfirm={async (ctx) => {
            const v = returnModalVehicle;
            const returnNote = [
              `↩ RETURNED ${new Date().toLocaleDateString()}: ${ctx.reason}`,
              `Original issue resolved: ${ctx.originalResolved}`,
              `Same issue: ${ctx.sameIssue}`,
              ctx.newSymptoms ? `New symptoms: ${ctx.newSymptoms}` : '',
            ].filter(Boolean).join('\n');

            try {
              await updateVehicleServiceRecord(v.id, {
                status: 'In Progress',
                recommendation: returnNote,
              });
              setVehicles(prev => prev.map(x => x.id === v.id ? { ...x, status: 'In Progress', recommendation: returnNote } : x));
              if (drawerVehicle?.id === v.id) setDrawerVehicle(prev => prev ? { ...prev, status: 'In Progress', recommendation: returnNote } : prev);
              notify(`${v.label} returned — status set to In Progress.`);
            } catch { /* status update best-effort */ }

            const owner = customers.find(c => c.id === v.customerId);
            dispatch({
              type: 'OPEN_NEW_JOB_CARD',
              prefill: {
                customerName: owner?.name,
                customerId: v.customerId,
                vehicle: v.label,
                notes: [
                  `↩ RETURN JOB — ${v.label}`,
                  `Reason: ${ctx.reason}`,
                  `Original issue resolved: ${ctx.originalResolved}`,
                  `Same issue: ${ctx.sameIssue}`,
                  ctx.newSymptoms ? `New symptoms: ${ctx.newSymptoms}` : '',
                ].filter(Boolean).join('\n'),
              },
            });
            setReturnModalVehicle(null);
            setDrawerVehicle(null);
          }}
        />
      )}

      {/* ── Transfer Modal ── */}
      {transferTarget && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 1100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
          onClick={e => { if (e.target === e.currentTarget) setTransferTarget(null); }}>
          <div style={{ background: 'var(--surface)', borderRadius: 16, width: '100%', maxWidth: 420, padding: 28, boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }}>
            <div style={{ marginBottom: 20 }}>
              <h2 style={{ margin: '0 0 4px', fontSize: 18, fontWeight: 700 }}>⇄ Transfer Vehicle</h2>
              <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13 }}>{transferTarget.label} · {transferTarget.plate}</p>
            </div>

            <div style={{ background: 'var(--surface-soft)', borderRadius: 10, padding: '10px 14px', marginBottom: 20, fontSize: 13, color: 'var(--muted)' }}>
              Currently at: <strong style={{ color: 'var(--text)' }}>{currentShop?.name ?? '—'}</strong>
            </div>

            <p style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>Move to:</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {shops.filter(s => s.id !== currentShop?.id).map(s => (
                <button
                  key={s.id}
                  disabled={transferring}
                  onClick={() => handleTransfer(s.id)}
                  style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    padding: '14px 18px', borderRadius: 10, border: '1px solid var(--line)',
                    background: 'var(--surface)', cursor: transferring ? 'not-allowed' : 'pointer',
                    fontSize: 14, fontWeight: 600, color: 'var(--text)', textAlign: 'left',
                    transition: 'background .15s, border-color .15s',
                    opacity: transferring ? 0.6 : 1,
                  }}
                  onMouseEnter={e => { e.currentTarget.style.background = 'rgba(37,99,235,0.07)'; e.currentTarget.style.borderColor = '#93c5fd'; }}
                  onMouseLeave={e => { e.currentTarget.style.background = 'var(--surface)'; e.currentTarget.style.borderColor = 'var(--line)'; }}
                >
                  <span>🏢 {s.name}</span>
                  <span style={{ fontSize: 18, color: '#2563eb' }}>→</span>
                </button>
              ))}
            </div>

            <div style={{ marginTop: 20, paddingTop: 16, borderTop: '1px solid var(--line)', display: 'flex', justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setTransferTarget(null)} disabled={transferring}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {galleryVehicle && (
        <PhotoGalleryModal
          title={galleryVehicle.label}
          subtitle={`${galleryVehicle.plate} · ${galleryVehicle.vin}`}
          fetchImages={() => fetchVehicleImages(galleryVehicle.id)}
          uploadImage={(file, label) => uploadVehicleImage(galleryVehicle.id, file, label)}
          deleteImage={(id, url) => deleteVehicleImage(id, url, galleryVehicle.id)}
          saveOrder={async (ids) => { await updateVehicleServiceRecord(galleryVehicle.id, { imageIds: ids }); }}
          initialOrder={galleryVehicle.imageIds}
          onImagesChanged={(imgs) => {
            // The list behind the modal shows what it fetched on load. Without
            // this, a photo added or removed here does not appear until the
            // page is reloaded — which is indistinguishable from it not having
            // been saved.
            bumpThumbRequest(galleryVehicle.id);
            const refs = imgs.slice(0, 5).map(i => i.storagePath || i.url).filter(Boolean);
            setThumbs(prev => {
              const next = { ...prev };
              if (refs.length) next[galleryVehicle.id] = refs;
              else delete next[galleryVehicle.id];
              return next;
            });
          }}
          onClose={() => setGalleryVehicle(null)}
        />
      )}
      {drawerVehicle && (
        <VehicleDrawer
          vehicle={drawerVehicle}
          customers={customers}
          allVehicles={vehicles}
          technicians={technicians}
          thumbUrls={thumbs[drawerVehicle.id]}
          onClose={() => setDrawerVehicle(null)}
          onSwitchVehicle={v => setDrawerVehicle(v)}
          onSaved={updated => {
            setVehicles(prev => prev.map(v => v.id === updated.id ? updated : v));
            setDrawerVehicle(updated);
            notify(`${updated.label} updated.`);
          }}
          onDelete={() => { handleDeleteVehicle(drawerVehicle); setDrawerVehicle(null); }}
          onPhotos={() => { setGalleryVehicle(drawerVehicle); }}
          onThumbsUpdated={(vehicleId, urls) => {
            bumpThumbRequest(vehicleId);
            setThumbs(prev => ({ ...prev, [vehicleId]: urls }));
          }}
          onJobCard={() => {
            const owner = customers.find(c => c.id === drawerVehicle.customerId);
            dispatch({ type: 'OPEN_NEW_JOB_CARD', prefill: { customerName: owner?.name, customerId: drawerVehicle.customerId, vehicle: drawerVehicle.label } });
            setDrawerVehicle(null);
          }}
          onReturnJob={() => {
            setReturnModalVehicle(drawerVehicle);
          }}
          onCreateInvoice={async () => {
            const v = drawerVehicle;
            const owner = customers.find(c => c.id === v.customerId);
            try {
              const invNum = await nextInvoiceNumber();
              const inv = await createInvoice({
                invoiceNumber: invNum,
                customerName: owner?.name ?? '',
                customerId: owner?.id ?? '',
                vehicle: v.label,
                jobCardId: '',
                status: 'Draft',
                lines: [{ note: '', description: `Service — ${v.label}`, qty: 1, rate: 0 }],
                discount: 0, shopSupplies: 0, taxRate: 0,
                notes: `Vehicle: ${v.label}${v.issues ? `\nIssues: ${v.issues}` : ''}`,
                dueDate: '', paidDate: null, currency: newDocumentCurrency(getShopId()),
              });
              setDrawerVehicle(null);
              notify(`✓ Invoice ${inv.invoiceNumber} created`);
              dispatch({ type: 'SET_MODULE', module: 'invoices' });
              setTimeout(() => window.dispatchEvent(new CustomEvent('open-invoice', { detail: { invoiceNumber: inv.invoiceNumber } })), 100);
            } catch { notify('Failed to create invoice'); }
          }}
          onGoToCustomer={(customerId) => {
            setDrawerVehicle(null);
            dispatch({ type: 'SET_MODULE', module: 'customers' });
            setTimeout(() => window.dispatchEvent(new CustomEvent('open-customer', { detail: { customerId } })), 50);
          }}
          onCustomerCreated={(newCust) => {
            setCustomers(prev => [...prev, newCust].sort((a, b) => a.name.localeCompare(b.name)));
          }}
          onGoToModule={(module) => {
            setDrawerVehicle(null);
            dispatch({ type: 'SET_MODULE', module });
          }}
        />
      )}

      {/* ── Toolbar ── */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        {/* View toggle */}
        <div style={{ display: 'flex', gap: 6 }}>
          <ViewBtn mode="grid"    current={viewMode} icon="⊞" label="Grid"           onClick={() => setViewMode('grid')} />
          <ViewBtn mode="list"    current={viewMode} icon="☰" label="List"           onClick={() => setViewMode('list')} />
          <ViewBtn mode="service" current={viewMode} icon="📋" label="Service Records" onClick={() => setViewMode('service')} />
          <ViewBtn mode="kanban"  current={viewMode} icon="🗂" label="Kanban"         onClick={() => setViewMode('kanban')} />
        </div>
        <button className="btn btn-primary" onClick={() => { setShowForm(v => !v); setVinError(''); setForm(EMPTY_FORM); setEditingId(null); setShowAddCustomer(false); setCustSearch(''); setCustVehicles([]); }}>
          {showForm ? 'Cancel' : '+ Add Vehicle'}
        </button>
      </div>

      {/* ── Search + Status filters (list & service views) ── */}
      {(viewMode === 'list' || viewMode === 'service') && (
        <div style={{ marginBottom: 14 }}>
          {/* Search + Customer filter row */}
          <div style={{ display: 'flex', gap: 8, marginBottom: 10, alignItems: 'center' }}>
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search customer, vehicle, VIN, plate, tech…"
              style={{ flex: 1, padding: '7px 12px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-soft)', color: 'var(--text)', fontSize: 13, boxSizing: 'border-box' }}
            />
            {/* Customer filter dropdown */}
            <div style={{ position: 'relative', flexShrink: 0 }}>
              {customerFilter ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', background: 'rgba(204,0,0,0.08)', border: '1px solid rgba(204,0,0,0.3)', borderRadius: 8, fontSize: 13, fontWeight: 700, color: 'var(--accent)', cursor: 'default', whiteSpace: 'nowrap' }}>
                  👤 {custNameMap[customerFilter]}
                  <span style={{ fontSize: 12, color: 'var(--muted)', marginLeft: 2 }}>({filtered.length} vehicle{filtered.length !== 1 ? 's' : ''})</span>
                  <button onClick={() => { setCustomerFilter(''); setCustFilterSearch(''); }}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--accent)', fontWeight: 800, fontSize: 15, padding: '0 0 0 4px', lineHeight: 1 }}>×</button>
                </div>
              ) : (
                <div>
                  <input
                    value={custFilterSearch}
                    onChange={e => { setCustFilterSearch(e.target.value); setShowCustFilterDrop(true); }}
                    onFocus={() => setShowCustFilterDrop(true)}
                    onBlur={() => setTimeout(() => setShowCustFilterDrop(false), 150)}
                    placeholder="Filter by customer…"
                    // width: 200 fixed pushed this past a 375px viewport when it
                    // sat beside another control — the last 20px of horizontal
                    // scroll on this screen. A max-width keeps the desktop size
                    // while letting it shrink on a phone.
                    style={{ padding: '7px 12px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-soft)', color: 'var(--text)', fontSize: 13, width: '100%', maxWidth: 200, boxSizing: 'border-box' }}
                  />
                  {showCustFilterDrop && (
                    <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 300, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.2)', maxHeight: 280, overflowY: 'auto', marginTop: 2 }}>
                      {customers
                        .filter(c => !custFilterSearch || c.name.toLowerCase().includes(custFilterSearch.toLowerCase()))
                        .map(c => {
                          const vCount = vehicles.filter(v => v.customerId === c.id).length;
                          return (
                            <div key={c.id}
                              onMouseDown={() => { setCustomerFilter(c.id); setCustFilterSearch(''); setShowCustFilterDrop(false); }}
                              style={{ padding: '9px 13px', cursor: 'pointer', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                              onMouseEnter={e => (e.currentTarget.style.background = 'var(--surface-soft)')}
                              onMouseLeave={e => (e.currentTarget.style.background = '')}>
                              <span style={{ fontWeight: 600, fontSize: 13 }}>{c.name}</span>
                              <span style={{ fontSize: 11, color: 'var(--muted)', background: 'var(--surface-soft)', borderRadius: 5, padding: '2px 7px', fontWeight: 600 }}>{vCount} vehicle{vCount !== 1 ? 's' : ''}</span>
                            </div>
                          );
                        })}
                      {customers.filter(c => !custFilterSearch || c.name.toLowerCase().includes(custFilterSearch.toLowerCase())).length === 0 && (
                        <div style={{ padding: '12px 14px', color: 'var(--muted)', fontSize: 13 }}>No customers found</div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
          {/* ── Location + completion month ──
              Both locations are mirrored into one list, so every count and every
              report silently spanned both. These two controls are what make
              "completed at Location 1 in July" a question the page can answer. */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 12 }}>
            {shops.length > 1 && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--muted)' }}>
                LOCATION
                <select value={shopFilter} onChange={e => setShopFilter(e.target.value)}
                  style={{ padding: '7px 10px', borderRadius: 7, border: '1px solid var(--line)', background: 'var(--surface-soft)', color: 'var(--text)', fontSize: 13, fontWeight: 600 }}>
                  <option value="">All locations</option>
                  {shops.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
            )}

            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--muted)' }}>
              RECEIVED IN
              <select value={receivedMonth} onChange={e => setReceivedMonth(Number(e.target.value))}
                style={{ padding: '7px 10px', borderRadius: 7, border: '1px solid var(--line)', background: 'var(--surface-soft)', color: 'var(--text)', fontSize: 13, fontWeight: 600 }}>
                <option value={0}>Any date</option>
                {['January','February','March','April','May','June','July','August','September','October','November','December']
                  .map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                <option value={RECEIVED_CUSTOM_RANGE}>Custom date range…</option>
              </select>
              {receivedMonth !== RECEIVED_CUSTOM_RANGE && (
                <select value={receivedYear} onChange={e => setReceivedYear(Number(e.target.value))} disabled={!receivedMonth}
                  style={{ padding: '7px 10px', borderRadius: 7, border: '1px solid var(--line)', background: 'var(--surface-soft)', color: 'var(--text)', fontSize: 13, fontWeight: 600, opacity: receivedMonth ? 1 : 0.5 }}>
                  {Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - i)
                    .map(y => <option key={y} value={y}>{y}</option>)}
                </select>
              )}
              {receivedMonth === RECEIVED_CUSTOM_RANGE && (
                <>
                  <span style={{ fontWeight: 600 }}>from</span>
                  <input type="date" value={receivedFrom} max={receivedTo || undefined} onChange={e => setReceivedFrom(e.target.value)}
                    aria-label="Received from"
                    style={{ padding: '6px 8px', borderRadius: 7, border: '1px solid var(--line)', background: 'var(--surface-soft)', color: 'var(--text)', fontSize: 13, fontWeight: 600 }} />
                  <span style={{ fontWeight: 600 }}>to</span>
                  <input type="date" value={receivedTo} min={receivedFrom || undefined} onChange={e => setReceivedTo(e.target.value)}
                    aria-label="Received to"
                    style={{ padding: '6px 8px', borderRadius: 7, border: '1px solid var(--line)', background: 'var(--surface-soft)', color: 'var(--text)', fontSize: 13, fontWeight: 600 }} />
                </>
              )}
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--muted)' }}>
              COMPLETED IN
              <select value={monthFilter} onChange={e => setMonthFilter(Number(e.target.value))}
                style={{ padding: '7px 10px', borderRadius: 7, border: '1px solid var(--line)', background: 'var(--surface-soft)', color: 'var(--text)', fontSize: 13, fontWeight: 600 }}>
                <option value={0}>Any date</option>
                {['January','February','March','April','May','June','July','August','September','October','November','December']
                  .map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                <option value={COMPLETED_CUSTOM_RANGE}>Custom date range…</option>
              </select>
              {monthFilter !== COMPLETED_CUSTOM_RANGE && (
                <select value={yearFilter} onChange={e => setYearFilter(Number(e.target.value))} disabled={!monthFilter}
                  style={{ padding: '7px 10px', borderRadius: 7, border: '1px solid var(--line)', background: 'var(--surface-soft)', color: 'var(--text)', fontSize: 13, fontWeight: 600, opacity: monthFilter ? 1 : 0.5 }}>
                  {Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - i)
                    .map(y => <option key={y} value={y}>{y}</option>)}
                </select>
              )}
              {monthFilter === COMPLETED_CUSTOM_RANGE && (
                <>
                  <span style={{ fontWeight: 600 }}>from</span>
                  <input type="date" value={completedFrom} max={completedTo || undefined} onChange={e => setCompletedFrom(e.target.value)}
                    aria-label="Completed from"
                    style={{ padding: '6px 8px', borderRadius: 7, border: '1px solid var(--line)', background: 'var(--surface-soft)', color: 'var(--text)', fontSize: 13, fontWeight: 600 }} />
                  <span style={{ fontWeight: 600 }}>to</span>
                  <input type="date" value={completedTo} min={completedFrom || undefined} onChange={e => setCompletedTo(e.target.value)}
                    aria-label="Completed to"
                    style={{ padding: '6px 8px', borderRadius: 7, border: '1px solid var(--line)', background: 'var(--surface-soft)', color: 'var(--text)', fontSize: 13, fontWeight: 600 }} />
                </>
              )}
            </label>

            {(shopFilter || monthFilter !== 0 || receivedMonth !== 0) && (
              <button className="btn" onClick={() => { setShopFilter(''); setMonthFilter(0); setCompletedFrom(''); setCompletedTo(''); setReceivedMonth(0); setReceivedFrom(''); setReceivedTo(''); }}
                style={{ fontSize: 12, fontWeight: 700, padding: '6px 12px' }}>
                ✕ Clear filters
              </button>
            )}

            {/* The intake search, as a report. Exports exactly the rows on screen. */}
            {(receivedActive || completedActive) && (
              <button className="btn" onClick={exportVehiclesCsv} disabled={filtered.length === 0}
                title="Download the vehicles shown below as a CSV (no VINs)"
                style={{ fontSize: 12, fontWeight: 700, padding: '6px 12px' }}>
                ⬇ Export CSV
              </button>
            )}

            {receivedActive && !receivedBackwards && (
              <span title="Vehicles whose Date received falls in this period (both end days included). A car that comes in again takes the new arrival date. For every visit, use Reports → Vehicle Intake."
                style={{ fontSize: 11, fontWeight: 700, color: '#1e40af', background: 'rgba(37,99,235,0.1)', border: '1px solid rgba(37,99,235,0.35)', borderRadius: 6, padding: '5px 9px' }}>
                📥 {scoped.length} {scoped.length === 1 ? 'vehicle' : 'vehicles'} received {receivedFilter.kind === 'range' ? '' : 'in '}{describeReceived(receivedFilter)}
              </span>
            )}

            {receivedBackwards && (
              <span style={{ fontSize: 11, fontWeight: 700, color: '#b91c1c', background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.35)', borderRadius: 6, padding: '5px 9px' }}>
                ⚠ The &quot;from&quot; date is after the &quot;to&quot; date, so nothing can match. Swap them.
              </span>
            )}

            {receivedMonth === RECEIVED_CUSTOM_RANGE && !receivedActive && (
              <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)' }}>Pick a from date, a to date, or both.</span>
            )}

            {receivedActive && noReceivedDateCount > 0 && (
              <span title="These vehicles have no Date received, so no month can include them. Open one and set Date received."
                style={{ fontSize: 11, fontWeight: 700, color: '#b45309', background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.4)', borderRadius: 6, padding: '5px 9px' }}>
                ⚠ {noReceivedDateCount} {noReceivedDateCount === 1 ? 'vehicle has' : 'vehicles have'} no received date
              </span>
            )}

            {/* Says what the month selection did, so the open-status chips
                reading zero is understood rather than reported as the next
                bug. Names the way back in the same breath. */}
            {completedActive && (
              <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', background: 'var(--surface-soft)', border: '1px solid var(--line)', borderRadius: 6, padding: '5px 9px' }}>
                Completed work only — clear the month to see live jobs
              </span>
            )}

            {completedBackwards && (
              <span style={{ fontSize: 11, fontWeight: 700, color: '#b91c1c', background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.35)', borderRadius: 6, padding: '5px 9px' }}>
                ⚠ The &quot;from&quot; date is after the &quot;to&quot; date, so nothing can match. Swap them.
              </span>
            )}

            {monthFilter === COMPLETED_CUSTOM_RANGE && !completedActive && (
              <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)' }}>Pick a from date, a to date, or both.</span>
            )}

            {completedActive && monthJobs === null && !monthJobsError && (
              <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)' }}>Checking completed jobs…</span>
            )}

            {completedActive && monthJobs !== null && !monthJobsError && (
              <span title="Counted from signed-off repair orders and the closed-job archive for this month, matched to vehicles by name, plate or VIN."
                style={{ fontSize: 11, fontWeight: 700, color: '#166534', background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.35)', borderRadius: 6, padding: '5px 9px' }}>
                ✓ {monthJobs.length} {monthJobs.length === 1 ? 'job' : 'jobs'} completed in {describeCompleted(completedFilter)}
              </span>
            )}

            {completedActive && monthJobsError && (
              <span title={monthJobsError}
                style={{ fontSize: 11, fontWeight: 700, color: '#b91c1c', background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.35)', borderRadius: 6, padding: '5px 9px' }}>
                ⚠ Could not load completed jobs — showing vehicle status only
              </span>
            )}

            {completedActive && unmatchedJobCount > 0 && (
              <span title="These jobs were completed in this period but name a vehicle that is not in Vehicle Management, or a name shared by more than one vehicle, so they cannot be shown here. They are still counted in Reports."
                style={{ fontSize: 11, fontWeight: 700, color: '#b45309', background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.4)', borderRadius: 6, padding: '5px 9px' }}>
                ⚠ {unmatchedJobCount} completed {unmatchedJobCount === 1 ? 'job' : 'jobs'} not linked to a vehicle
              </span>
            )}

            {completedActive && completedMissingDate > 0 && (
              <span title="These were completed before a completion date was recorded, so they are dated by when the vehicle arrived — which may fall in a different month."
                style={{ fontSize: 11, fontWeight: 700, color: '#b45309', background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.4)', borderRadius: 6, padding: '5px 9px' }}>
                ⚠ {completedMissingDate} dated by arrival, not completion
              </span>
            )}

            {/* LIVE view: say what the in-shop chips are based on, so they are trusted. */}
            {!completedActive && openJobs !== null && (
              <span title="In Progress, Pending Approval and Pending Parts follow the repair orders that are open right now, not the status set by hand on each vehicle."
                style={{ fontSize: 11, fontWeight: 700, color: '#166534', background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.35)', borderRadius: 6, padding: '5px 9px' }}>
                ✓ Live status from {openJobs.length} open repair {openJobs.length === 1 ? 'order' : 'orders'}
              </span>
            )}

            {!completedActive && openJobsError && (
              <span title={openJobsError}
                style={{ fontSize: 11, fontWeight: 700, color: '#b91c1c', background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.35)', borderRadius: 6, padding: '5px 9px' }}>
                ⚠ Could not load open repair orders — chips show each vehicle&apos;s own status
              </span>
            )}

            {!completedActive && unlinkedOpen.length > 0 && (
              <span title="These repair orders are open but name a vehicle that is not in Vehicle Management, or a name shared by more than one vehicle, so they cannot move a chip. They are listed below the table."
                style={{ fontSize: 11, fontWeight: 700, color: '#b45309', background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.4)', borderRadius: 6, padding: '5px 9px' }}>
                ⚠ {unlinkedOpen.length} open repair {unlinkedOpen.length === 1 ? 'order' : 'orders'} not linked to a vehicle
              </span>
            )}
          </div>

          <FilterPills statuses={STATUS_FILTERS} active={statusFilter} counts={counts} onChange={v => setStatusFilter(v as typeof statusFilter)} />
        </div>
      )}

      {/* ── Add / Edit Form ── */}
      {showForm && (
        <form onSubmit={handleSave} style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 10, padding: 20, marginBottom: 20, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div style={{ gridColumn: '1 / -1', fontWeight: 700, fontSize: 15, marginBottom: 4 }}>{editingId ? '✏ Edit Vehicle' : '+ Add Vehicle'}</div>
          {/* ── Customer picker with search + quick-add ── */}
          <div style={{ gridColumn: '1 / -1' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
              <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Customer *</label>
              <button type="button" onClick={() => { setShowAddCustomer(v => !v); setNewCust({ name: custSearch, phone: '', email: '', type: 'Individual' }); }}
                style={{ fontSize: 12, fontWeight: 700, color: '#2196f3', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
                {showAddCustomer ? '✕ Cancel' : '+ New Customer'}
              </button>
            </div>

            {/* Search + dropdown */}
            {!showAddCustomer && (
              <div style={{ position: 'relative' }}>
                <input
                  value={custSearch || (form.customerId ? (customers.find(c => c.id === form.customerId)?.name ?? '') : '')}
                  onChange={e => { setCustSearch(e.target.value); if (!e.target.value) setForm(f => ({ ...f, customerId: '' })); }}
                  onFocus={e => { setCustSearch(''); e.target.select(); }}
                  placeholder="Search customers…"
                  required={!form.customerId}
                  style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: `1px solid ${form.customerId ? '#22c55e' : 'var(--line)'}`, background: 'var(--surface-soft)', color: 'var(--text)', boxSizing: 'border-box', fontSize: 14 }}
                />
                {custSearch && (
                  <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 50, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.18)', maxHeight: 220, overflowY: 'auto', marginTop: 2 }}>
                    {customers.filter(c => c.name.toLowerCase().includes(custSearch.toLowerCase())).length === 0 ? (
                      <div style={{ padding: '12px 14px', color: 'var(--muted)', fontSize: 13 }}>
                        No match — <button type="button" onClick={() => { setShowAddCustomer(true); setNewCust({ name: custSearch, phone: '', email: '', type: 'Individual' }); setCustSearch(''); }}
                          style={{ color: '#2196f3', fontWeight: 700, background: 'none', border: 'none', cursor: 'pointer', fontSize: 13 }}>Create "{custSearch}" as new customer →</button>
                      </div>
                    ) : customers.filter(c => c.name.toLowerCase().includes(custSearch.toLowerCase())).map(c => {
                      const custVehicles = vehicles.filter(v => v.customerId === c.id);
                      return (
                        <div key={c.id} onClick={() => handleCustomerSelect(c.id)}
                          style={{ padding: '10px 14px', cursor: 'pointer', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                          onMouseEnter={e => (e.currentTarget.style.background = 'var(--surface-soft)') as unknown as void}
                          onMouseLeave={e => (e.currentTarget.style.background = 'transparent') as unknown as void}>
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 14 }}>{c.name}</div>
                            {(c.phone || c.email) && <div style={{ fontSize: 11, color: 'var(--muted)' }}>{c.phone}{c.phone && c.email ? ' · ' : ''}{c.email}</div>}
                          </div>
                          {custVehicles.length > 0 && <span style={{ fontSize: 11, color: 'var(--muted)', background: 'var(--surface-soft)', borderRadius: 10, padding: '2px 8px', flexShrink: 0 }}>{custVehicles.length} vehicle{custVehicles.length !== 1 ? 's' : ''}</span>}
                        </div>
                      );
                    })}
                  </div>
                )}
                {form.customerId && !custSearch && (
                  <div style={{ marginTop: 4, fontSize: 11, color: '#22c55e', fontWeight: 600 }}>✓ Customer selected</div>
                )}
              </div>
            )}

            {/* Inline new-customer mini-form */}
            {showAddCustomer && (
              <div style={{ background: 'rgba(33,150,243,0.04)', border: '1px solid rgba(33,150,243,0.25)', borderRadius: 10, padding: 14, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div style={{ gridColumn: '1 / -1', fontSize: 12, fontWeight: 700, color: '#2196f3', marginBottom: 2 }}>➕ New Customer</div>
                <div className="login-field" style={{ gridColumn: '1 / -1' }}>
                  <label>Name *</label>
                  <input value={newCust.name} onChange={e => setNewCust(n => ({ ...n, name: e.target.value }))} placeholder="Company or person name" autoFocus />
                </div>
                <div className="login-field">
                  <label>Phone</label>
                  <input value={newCust.phone} onChange={e => setNewCust(n => ({ ...n, phone: e.target.value }))} placeholder="+66 81 234 5678" />
                </div>
                <div className="login-field">
                  <label>Email</label>
                  <input value={newCust.email} onChange={e => setNewCust(n => ({ ...n, email: e.target.value }))} placeholder="email@example.com" type="email" />
                </div>
                <div className="login-field">
                  <label>Type</label>
                  <select value={newCust.type} onChange={e => setNewCust(n => ({ ...n, type: e.target.value }))} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '9px 12px', background: 'var(--surface-soft)', color: 'var(--text)' }}>
                    <option>Individual</option><option>Business</option><option>Fleet</option>
                  </select>
                </div>
                <div style={{ display: 'flex', gap: 8, gridColumn: '1 / -1', justifyContent: 'flex-end' }}>
                  <button type="button" className="btn" onClick={() => setShowAddCustomer(false)}>Cancel</button>
                  <button type="button" className="btn btn-primary" disabled={savingCust || !newCust.name.trim()} onClick={handleAddCustomer}>{savingCust ? 'Saving…' : 'Create & Select'}</button>
                </div>
              </div>
            )}
          </div>
          {/* ── Existing vehicle picker (shown when customer has multiple cars) ── */}
          {custVehicles.length > 0 && form.customerId && (
            <div style={{ gridColumn: '1 / -1', background: 'rgba(33,150,243,0.04)', border: '1px solid rgba(33,150,243,0.25)', borderRadius: 10, overflow: 'hidden' }}>
              <div style={{ padding: '8px 14px', background: 'rgba(33,150,243,0.08)', borderBottom: '1px solid rgba(33,150,243,0.15)', fontSize: 11, fontWeight: 800, color: '#2196f3', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                🚗 {customers.find(c => c.id === form.customerId)?.name} has {custVehicles.length} vehicle{custVehicles.length !== 1 ? 's' : ''} on file — select to pre-fill, or fill in manually below
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 1, background: 'rgba(33,150,243,0.1)' }}>
                {custVehicles.map(v => {
                  const isSelected = form.label === v.label && form.vin === v.vin;
                  return (
                    <div key={v.id} onClick={() => applyVehicleTemplate(form.customerId, v)}
                      style={{ padding: '10px 14px', cursor: 'pointer', background: isSelected ? 'rgba(33,150,243,0.12)' : 'var(--surface)', display: 'flex', flexDirection: 'column', gap: 3, borderLeft: isSelected ? '3px solid #2196f3' : '3px solid transparent', transition: 'all .12s' }}
                      onMouseEnter={e => { if (!isSelected) e.currentTarget.style.background = 'rgba(33,150,243,0.06)'; }}
                      onMouseLeave={e => { if (!isSelected) e.currentTarget.style.background = 'var(--surface)'; }}>
                      <div style={{ fontWeight: 700, fontSize: 13, color: isSelected ? '#2196f3' : 'var(--text)' }}>{v.label}</div>
                      <div style={{ fontSize: 11, color: 'var(--muted)', display: 'flex', gap: 8 }}>
                        {v.plate && <span>🔢 {v.plate}</span>}
                        {v.vin && <span style={{ fontFamily: 'monospace' }}>{v.vin.slice(0, 8)}…</span>}
                      </div>
                      {v.status && <span style={{ fontSize: 10, fontWeight: 700, color: '#2196f3', alignSelf: 'flex-start', marginTop: 2 }}>{isSelected ? '✓ Selected' : 'Click to pre-fill →'}</span>}
                    </div>
                  );
                })}
                <div onClick={() => setForm(f => ({ ...f, label: '', vin: '', trim: '', engine: '', transmission: '', plate: '' }))}
                  style={{ padding: '10px 14px', cursor: 'pointer', background: (!form.label && !form.vin) ? 'rgba(76,175,80,0.08)' : 'var(--surface)', display: 'flex', flexDirection: 'column', gap: 3, justifyContent: 'center', borderLeft: (!form.label && !form.vin) ? '3px solid #4caf50' : '3px solid transparent', transition: 'all .12s' }}
                  onMouseEnter={e => e.currentTarget.style.background = 'rgba(76,175,80,0.06)'}
                  onMouseLeave={e => e.currentTarget.style.background = (!form.label && !form.vin) ? 'rgba(76,175,80,0.08)' : 'var(--surface)'}>
                  <div style={{ fontWeight: 700, fontSize: 13, color: '#4caf50' }}>ï¼‹ New vehicle</div>
                  <div style={{ fontSize: 11, color: 'var(--muted)' }}>Fill in the fields below manually</div>
                </div>
              </div>
            </div>
          )}

          {field('label', 'Vehicle (Year Make Model) *', '2023 Ford F-150')}
          <div className="login-field">
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>VIN</span>
              <span style={{ fontSize: 11, fontWeight: 600, color: form.vin.length === 17 ? '#22c55e' : form.vin.length > 0 ? '#f59e0b' : 'var(--muted)' }}>{form.vin.length}/17</span>
            </label>
            <input value={form.vin} onChange={e => { const v = e.target.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 17); setForm(f => ({ ...f, vin: v })); if (vinError) setVinError(''); setFormVinMsg(''); if (v.length === 17) decodeVinForForm(v); }} placeholder="1FTFW1E85PFA24680" maxLength={17} style={{ borderColor: vinError ? '#ef4444' : form.vin.length === 17 ? '#22c55e' : undefined, fontFamily: 'monospace', letterSpacing: '0.08em' }} />
            {vinError && <div style={{ marginTop: 4, fontSize: 12, color: '#ef4444', fontWeight: 600 }}>⚠ {vinError}</div>}
            {!vinError && formVinMsg && <div style={{ marginTop: 4, fontSize: 11, color: formVinMsg.startsWith('✓') ? '#22c55e' : formVinMsg.startsWith('⏳') ? '#3b82f6' : '#ef4444', fontWeight: 600 }}>{formVinMsg}</div>}
            {!vinError && !formVinMsg && form.vin.length > 0 && form.vin.length < 17 && <div style={{ marginTop: 4, fontSize: 11, color: '#f59e0b' }}>{17 - form.vin.length} more needed</div>}
          </div>
          {field('trim', 'Trim', 'XL SuperCrew 4WD')}
          {field('engine', 'Engine', '3.5L EcoBoost')}
          {field('transmission', 'Transmission', '10-speed automatic')}
          {field('mileage', 'Mileage', '48,000')}
          {field('plate', 'Plate', 'ABC-1234')}
          <div className="login-field" style={{ gridColumn: '1 / -1' }}>
            <label>Recommended Service</label>
            <input value={form.recommendation} onChange={e => setForm(f => ({ ...f, recommendation: e.target.value }))} placeholder="e.g. Oil change due at 50k" />
          </div>
          <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => { setShowForm(false); setEditingId(null); setForm(EMPTY_FORM); setShowAddCustomer(false); setCustSearch(''); setCustVehicles([]); }}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : editingId ? 'Update Vehicle' : 'Save Vehicle'}</button>
          </div>
        </form>
      )}

      {loading && <p style={{ color: 'var(--muted)', padding: 16 }}>Loading vehicles…</p>}
      {error && <p style={{ color: 'var(--danger)', padding: 16 }}>{error}</p>}
      {!loading && vehicles.length === 0 && <p style={{ color: 'var(--muted)', padding: 16 }}>No vehicles yet. Add your first one above.</p>}

      {/* ══════════════════════════════════════════════════ */}
      {/* GRID VIEW                                         */}
      {/* ══════════════════════════════════════════════════ */}
      {viewMode === 'grid' && vehicles.length > 0 && (
        <>
          <div className="grid cols-3">
            {vehicles.map(v => (
              <article key={v.id} className="card vehicle-card" style={{ overflow: 'hidden', padding: 0 }}>
                {enableVehiclePhotos && (() => {
                  const photos = thumbs[v.id] ?? [];
                  const count = photos.length;
                  return (
                    <div onClick={() => setGalleryVehicle(v)} style={{ height: 160, cursor: 'pointer', position: 'relative', overflow: 'hidden', borderBottom: '1px solid var(--line)', display: 'flex', background: '#000' }}>
                      {count === 0 && <div style={{ flex: 1, background: 'var(--surface-soft)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, color: 'var(--muted)' }}><span style={{ fontSize: 32 }}>🚗</span><span style={{ fontSize: 12 }}>Add photos</span></div>}
                      {count === 1 && <StorageImage url={photos[0]} alt="" style={{ flex: 1, width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
                      {count === 2 && (<><StorageImage url={photos[0]} alt="" style={{ flex: 1, height: '100%', objectFit: 'cover', display: 'block', borderRight: '2px solid #000' }} /><StorageImage url={photos[1]} alt="" style={{ flex: 1, height: '100%', objectFit: 'cover', display: 'block' }} /></>)}
                      {count >= 3 && (<>
                        <StorageImage url={photos[0]} alt="" style={{ width: '62%', height: '100%', objectFit: 'cover', display: 'block', flexShrink: 0, borderRight: '2px solid #000' }} />
                        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
                          {photos.slice(1, 5).map((url, i, arr) => (
                            <div key={i} style={{ flex: 1, position: 'relative', overflow: 'hidden' }}>
                              <StorageImage url={url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                              {i === arr.length - 1 && count > 5 && <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 700, fontSize: 14 }}>+{count - 4} more</div>}
                            </div>
                          ))}
                        </div>
                      </>)}
                      <div style={{ position: 'absolute', bottom: 8, right: 8, background: 'rgba(0,0,0,0.65)', color: '#fff', fontSize: 11, padding: '3px 8px', borderRadius: 6, pointerEvents: 'none' }}>📷 {count > 0 ? `${count} photo${count !== 1 ? 's' : ''}` : 'Photos'}</div>
                    </div>
                  );
                })()}
                <div style={{ padding: 14 }}>
                  <div className="vehicle-title">
                    <div><strong>{v.label}</strong><span className="meta">{v.trim}</span></div>
                    <Badge text={statusOf(v) || 'No open jobs'} />
                  </div>
                  <div className="kv" style={{ marginTop: 10 }}>
                    <div><span>VIN</span><strong style={{ fontSize: 11 }}>{v.vin || '—'}</strong></div>
                    <div><span>Mileage</span><strong>{v.mileage || '—'}</strong></div>
                    <div><span>Engine</span><strong>{v.engine || '—'}</strong></div>
                    <div><span>Plate</span><strong>{v.plate || '—'}</strong></div>
                  </div>
                  {v.recommendation && <div className="empty-note" style={{ marginTop: 10 }}>Recommended: {v.recommendation}</div>}
                  <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                    <button className="btn btn-primary" style={{ flex: 1, fontSize: 13 }} onClick={() => {
                      const owner = customers.find(c => c.id === v.customerId);
                      dispatch({ type: 'OPEN_NEW_JOB_CARD', prefill: { customerName: owner?.name, customerId: v.customerId, vehicle: v.label } });
                    }}>ï¼‹ Job Card</button>
                    {enableVehiclePhotos && <button className="btn" style={{ fontSize: 13 }} onClick={() => setGalleryVehicle(v)}>📷 Photos</button>}
                    {enableVehicleEdit && <button className="btn" style={{ fontSize: 13 }} onClick={() => {
                      setEditingId(v.id);
                      setForm({ customerId: v.customerId, vin: v.vin, label: v.label, trim: v.trim, engine: v.engine, transmission: v.transmission, mileage: v.mileage, plate: v.plate, status: v.status || 'Active', recommendation: v.recommendation });
                      setVinError('');
                      setShowForm(true);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}>✏ Edit</button>}
                  </div>
                </div>
              </article>
            ))}
          </div>

          <Panel title="Vehicle Service History" hint="Ownership, job cards, repair orders, diagnostics, and recommendations">
            <table>
              <thead>
                <tr><th>Vehicle</th><th>Transmission</th><th>Status</th><th>Recommendation</th><th>Action</th></tr>
              </thead>
              <tbody>
                {vehicles.map(v => (
                  <tr key={v.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        {enableVehiclePhotos && ((thumbs[v.id]?.[0])
                          ? <StorageImage url={thumbs[v.id][0]} alt="" style={{ width: 40, height: 32, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--line)', cursor: 'pointer' }} onClick={() => setGalleryVehicle(v)} />
                          : <div style={{ width: 40, height: 32, borderRadius: 6, background: 'var(--surface-soft)', border: '1px solid var(--line)', display: 'grid', placeItems: 'center', fontSize: 16, cursor: 'pointer' }} onClick={() => setGalleryVehicle(v)}>🚗</div>
                        )}
                        <div><strong>{v.label}</strong><div className="meta">{v.plate}</div></div>
                      </div>
                    </td>
                    <td>{v.transmission}</td>
                    <td><Badge text={statusOf(v) || 'No open jobs'} /></td>
                    <td>{v.recommendation}</td>
                    <td>
                      <div className="row-actions">
                        {enableVehiclePhotos && <button className="mini-btn" onClick={() => setGalleryVehicle(v)}>📷 Photos</button>}
                        {(role === 'owner' || role === 'manager') && shops.length > 1 && (
                          <button className="mini-btn" style={{ color: '#2563eb', borderColor: '#93c5fd' }} onClick={() => setTransferTarget(v)}>⇄ Transfer</button>
                        )}
                        <button className="mini-btn" style={{ color: '#ef4444' }} onClick={() => handleDeleteVehicle(v)}>Delete</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        </>
      )}

      {/* ══════════════════════════════════════════════════ */}
      {/* LIST VIEW                                         */}
      {/* ══════════════════════════════════════════════════ */}
      {viewMode === 'list' && filtered.length > 0 && (
        <div style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 10, overflow: 'hidden' }}>
          <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--line)', fontSize: 12, color: 'var(--muted)', fontWeight: 600 }}>
            {filtered.length} vehicle{filtered.length !== 1 ? 's' : ''} {statusFilter !== 'All' ? `· ${statusFilter}` : ''}
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: '2px solid var(--line)', background: 'var(--surface-soft)' }}>
                {['Vehicle', 'Customer', 'Year · Make · Model', 'VIN', 'Plate', 'Fuel', 'Status', 'Assigned Tech', 'Received', ...(completedActive ? ['Completed'] : []), ''].map(h => (
                  <th key={h} style={{ textAlign: 'left', padding: '9px 12px', fontSize: 11, color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', whiteSpace: 'nowrap' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map(v => (
                <tr key={v.id} onClick={() => setDrawerVehicle(v)} style={{ borderBottom: '1px solid var(--line)', cursor: 'pointer', transition: 'background .1s' }}
                  onMouseEnter={e => (e.currentTarget.style.background = 'var(--surface-soft)')}
                  onMouseLeave={e => (e.currentTarget.style.background = '')}>
                  <td style={{ padding: '10px 12px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {enableVehiclePhotos && (
                        thumbs[v.id]?.[0]
                          ? <StorageImage url={thumbs[v.id][0]} alt="" style={{ width: 36, height: 28, objectFit: 'cover', borderRadius: 5, border: '1px solid var(--line)', cursor: 'pointer', flexShrink: 0 }} onClick={e => { e.stopPropagation(); setGalleryVehicle(v); }} />
                          : <div style={{ width: 36, height: 28, borderRadius: 5, background: 'var(--surface-soft)', border: '1px solid var(--line)', display: 'grid', placeItems: 'center', fontSize: 14, cursor: 'pointer', flexShrink: 0 }} onClick={e => { e.stopPropagation(); setGalleryVehicle(v); }}>🚗</div>
                      )}
                      <span style={{ fontWeight: 600, fontSize: 13 }}>{v.label}</span>
                    </div>
                  </td>
                  <td style={{ padding: '10px 12px' }}>
                    {(() => { const c = customers.find(cu => cu.id === v.customerId); return c ? <span style={{ fontWeight: 600, fontSize: 13 }}>{c.name}</span> : <span style={{ color: 'var(--muted)', fontSize: 12 }}>—</span>; })()}
                  </td>
                  <td style={{ padding: '10px 12px', color: 'var(--muted)', fontSize: 12 }}>{[v.year, v.make, v.model].filter(Boolean).join(' ') || '—'}</td>
                  <td style={{ padding: '10px 12px', fontFamily: 'monospace', fontSize: 11 }}>{v.vin || '—'}</td>
                  <td style={{ padding: '10px 12px', fontWeight: 600 }}>{v.plate || '—'}</td>
                  <td style={{ padding: '10px 12px', color: 'var(--muted)', fontSize: 12 }}>{v.fuelType || '—'}</td>
                  <td style={{ padding: '10px 12px' }}>
                    <StatusPill status={statusOf(v)} />
                    {statusOf(v) !== v.status && (
                      <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 3 }}
                        title={completedActive
                          ? 'Its own status in Vehicle Management right now; the job was completed in the selected month'
                          : 'The status set on the vehicle by hand. The chip above follows its open repair orders instead.'}>
                        {completedActive ? 'now' : 'flag'}: {v.status || 'No open jobs'}
                      </div>
                    )}
                    {['Pending', 'Pending Approval', 'Pending Parts', 'Returned Job'].includes(v.status) && v.recommendation && (
                      <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 3, maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={v.recommendation}>
                        📝 {v.recommendation}
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '10px 12px', fontSize: 12 }}>
                    {techsOf(v).length > 0
                      ? techsOf(v).map(t => {
                          const c = techColor(t);
                          return <span key={t} style={{ display: 'inline-block', background: c.bg, color: c.color, border: `1px solid ${c.border}`, borderRadius: 20, padding: '1px 7px', fontSize: 11, fontWeight: 600, marginRight: 3, marginBottom: 2 }}>{t}</span>;
                        })
                      : <span style={{ color: 'var(--muted)' }}>—</span>
                    }
                  </td>
                  <td style={{ padding: '10px 12px', fontSize: 12, color: 'var(--muted)', whiteSpace: 'nowrap' }}>
                    {v.dateReceived ? new Date(v.dateReceived).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}
                  </td>
                  {completedActive && (() => {
                    const done = completionDateFor(v);
                    return (
                      <td style={{ padding: '10px 12px', fontSize: 12, whiteSpace: 'nowrap', fontWeight: 600 }}
                        title={done ? (done.viaJob ? 'Date the job was signed off or closed' : "From the vehicle's own completion stamp") : 'No completion date recorded; this vehicle is placed by its arrival date'}>
                        {done
                          ? new Date(done.iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                          : <span style={{ color: '#b45309' }}>by arrival</span>}
                      </td>
                    );
                  })()}
                  <td style={{ padding: '10px 12px' }} onClick={e => e.stopPropagation()}>
                    <div style={{ display: 'flex', gap: 5 }}>
                      {enableVehiclePhotos && <button className="mini-btn" onClick={() => setGalleryVehicle(v)}>📷</button>}
                      {(role === 'owner' || role === 'manager') && shops.length > 1 && (
                        <button className="mini-btn" style={{ color: '#2563eb', borderColor: '#93c5fd' }} onClick={() => setTransferTarget(v)}>⇄ Transfer</button>
                      )}
                      <button className="mini-btn" style={{ color: '#ef4444' }} onClick={() => handleDeleteVehicle(v)}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {viewMode === 'list' && filtered.length === 0 && !loading && (
        <p style={{ color: 'var(--muted)', padding: 20, textAlign: 'center' }}>No vehicles match your filters.</p>
      )}

      {/* Jobs completed in the selected month that no single vehicle record could be
          attached to. Listed, not hidden: they happened and they are in Reports. */}
      {(viewMode === 'list' || viewMode === 'service') && completedActive && unlinked.length > 0 && (
        <div style={{ marginTop: 16, background: 'var(--surface)', border: '1px solid rgba(245,158,11,0.45)', borderRadius: 10, overflow: 'hidden' }}>
          <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--line)', background: 'rgba(245,158,11,0.08)' }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: '#b45309' }}>
              ⚠ {unlinked.length} completed {unlinked.length === 1 ? 'job' : 'jobs'} not linked to a vehicle
            </div>
            <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
              Completed in {describeCompleted(completedFilter)}, but the vehicle name on the job matches no single vehicle record. To link one, make the vehicle&apos;s name or plate in Vehicle Management match what the job says.
            </div>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--muted)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  {['Completed', 'Job', 'Customer', 'Vehicle on the job', 'Technician', 'Why not linked'].map(h => (
                    <th key={h} style={{ padding: '9px 12px', whiteSpace: 'nowrap' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {unlinked.map(u => (
                  <tr key={u.job.key} style={{ borderTop: '1px solid var(--line)' }}>
                    <td style={{ padding: '9px 12px', whiteSpace: 'nowrap', fontWeight: 600 }}>
                      {new Date(u.job.closedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                    </td>
                    <td style={{ padding: '9px 12px', whiteSpace: 'nowrap' }}>{u.job.roNumber || u.job.jobCardId || '—'}</td>
                    <td style={{ padding: '9px 12px' }}>{u.job.customerName || '—'}</td>
                    <td style={{ padding: '9px 12px', fontWeight: 600 }}>{u.job.vehicle || '—'}</td>
                    <td style={{ padding: '9px 12px' }}>{u.job.technician || '—'}</td>
                    <td style={{ padding: '9px 12px', color: 'var(--muted)', fontSize: 12 }}>{describeUnlinked(u)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Open repair orders no single vehicle record could be attached to (live view).
          Listed, not hidden: the work is open even though no chip can reflect it. */}
      {(viewMode === 'list' || viewMode === 'service') && !completedActive && unlinkedOpen.length > 0 && (
        <div style={{ marginTop: 16, background: 'var(--surface)', border: '1px solid rgba(245,158,11,0.45)', borderRadius: 10, overflow: 'hidden' }}>
          <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--line)', background: 'rgba(245,158,11,0.08)' }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: '#b45309' }}>
              ⚠ {unlinkedOpen.length} open repair {unlinkedOpen.length === 1 ? 'order' : 'orders'} not linked to a vehicle
            </div>
            <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
              These are open, but the vehicle name on the repair order matches no single vehicle record, so no chip above counts them. To link one, make the vehicle&apos;s name or plate in Vehicle Management match what the repair order says.
            </div>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--muted)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  {['Repair order', 'Status', 'Customer', 'Vehicle on the repair order', 'Technician', 'Why not linked'].map(h => (
                    <th key={h} style={{ padding: '9px 12px', whiteSpace: 'nowrap' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {unlinkedOpen.map(u => (
                  <tr key={u.item.key} style={{ borderTop: '1px solid var(--line)' }}>
                    <td style={{ padding: '9px 12px', whiteSpace: 'nowrap', fontWeight: 600 }}>{u.item.roNumber || u.item.jobCardId || '—'}</td>
                    <td style={{ padding: '9px 12px' }}><StatusPill status={u.item.status === 'Open' ? 'In Progress' : u.item.status} /></td>
                    <td style={{ padding: '9px 12px' }}>{u.item.customerName || '—'}</td>
                    <td style={{ padding: '9px 12px', fontWeight: 600 }}>{u.item.vehicle || '—'}</td>
                    <td style={{ padding: '9px 12px' }}>{u.item.technician || '—'}</td>
                    <td style={{ padding: '9px 12px', color: 'var(--muted)', fontSize: 12 }}>{describeUnlinked(u)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════ */}
      {/* KANBAN VIEW                                        */}
      {/* ══════════════════════════════════════════════════ */}
      {viewMode === 'kanban' && (
        <div style={{ overflowX: 'auto', paddingBottom: 12 }}>
          <div style={{ display: 'flex', gap: 14, minWidth: 'max-content', alignItems: 'flex-start' }}>
            {KANBAN_COLUMNS.map(col => {
              // Columns follow the live status (open repair orders), the same as the chips.
              const colVehicles = vehicles.filter(v => { const s = liveStatusOf(v); return s === col.status || col.extraStatuses.includes(s); });
              const isDropTarget = kanbanDragOver === col.status;
              return (
                <div
                  key={col.status}
                  onDragOver={e => { e.preventDefault(); setKanbanDragOver(col.status); }}
                  onDragLeave={() => setKanbanDragOver(null)}
                  onDrop={e => {
                    e.preventDefault();
                    if (kanbanDragId) handleKanbanMove(kanbanDragId, col.status);
                    setKanbanDragId(null); setKanbanDragOver(null);
                  }}
                  style={{
                    width: 240, minHeight: 200, borderRadius: 12, overflow: 'hidden',
                    border: isDropTarget ? `2px solid ${col.color}` : `2px solid ${col.border}`,
                    background: isDropTarget ? col.bg : 'var(--surface)',
                    transition: 'border-color .15s, background .15s',
                    boxShadow: isDropTarget ? `0 0 0 3px ${col.border}` : 'none',
                    flexShrink: 0,
                  }}
                >
                  {/* Column header */}
                  <div style={{ background: col.headerBg, borderBottom: `1px solid ${col.border}`, padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 16 }}>{col.icon}</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 800, fontSize: 12, color: col.color, textTransform: 'uppercase', letterSpacing: '0.06em', lineHeight: 1.2 }}>{col.label}</div>
                    </div>
                    <span style={{ background: col.color, color: '#fff', borderRadius: 20, padding: '1px 8px', fontSize: 11, fontWeight: 800, flexShrink: 0 }}>{colVehicles.length}</span>
                  </div>

                  {/* Cards */}
                  <div style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {colVehicles.length === 0 && (
                      <div style={{ padding: '20px 0', textAlign: 'center', color: 'var(--muted)', fontSize: 12 }}>
                        {isDropTarget ? '📥 Drop here' : 'No vehicles'}
                      </div>
                    )}
                    {colVehicles.map(v => {
                      const owner = customers.find(c => c.id === v.customerId);
                      const thumb = thumbs[v.id]?.[0];
                      return (
                        <div
                          key={v.id}
                          draggable
                          onDragStart={() => setKanbanDragId(v.id)}
                          onDragEnd={() => { setKanbanDragId(null); setKanbanDragOver(null); }}
                          style={{
                            background: kanbanDragId === v.id ? 'rgba(0,0,0,0.04)' : 'var(--surface)',
                            border: `1px solid ${col.border}`,
                            borderRadius: 10, overflow: 'hidden', cursor: 'grab',
                            opacity: kanbanDragId === v.id ? 0.4 : 1,
                            transition: 'opacity .15s, box-shadow .15s',
                            boxShadow: kanbanDragId !== v.id ? '0 1px 4px rgba(0,0,0,0.06)' : 'none',
                          }}
                        >
                          {/* Thumbnail */}
                          {enableVehiclePhotos && (
                            <div
                              onClick={() => setGalleryVehicle(v)}
                              style={{ height: 80, background: thumb ? '#000' : col.bg, cursor: 'pointer', overflow: 'hidden', borderBottom: `1px solid ${col.border}`, display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative' }}
                            >
                              {thumb
                                ? <StorageImage url={thumb} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                : <span style={{ fontSize: 26, opacity: 0.4 }}>🚗</span>
                              }
                              <div style={{ position: 'absolute', bottom: 4, right: 6, background: 'rgba(0,0,0,0.55)', color: '#fff', fontSize: 10, padding: '2px 6px', borderRadius: 5 }}>📷</div>
                            </div>
                          )}

                          {/* Card body */}
                          <div style={{ padding: '8px 10px' }}>
                            <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 2, lineHeight: 1.3 }}>{v.label}</div>
                            {owner && <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 2 }}>👤 {owner.name}</div>}
                            {v.plate && <div style={{ fontSize: 11, color: 'var(--muted)', fontFamily: 'monospace' }}>🔢 {v.plate}</div>}
                            {techsOf(v).length > 0 && (
                              <div style={{ marginTop: 5, display: 'flex', flexWrap: 'wrap', gap: 3 }}>
                                {techsOf(v).map(t => {
                                  const c = techColor(t);
                                  return <span key={t} style={{ background: c.bg, color: c.color, border: `1px solid ${c.border}`, borderRadius: 20, padding: '1px 6px', fontSize: 10, fontWeight: 600 }}>{t}</span>;
                                })}
                              </div>
                            )}

                            {/* Linked feature actions */}
                            <div style={{ marginTop: 8, display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                              <button
                                onClick={() => setDrawerVehicle(v)}
                                style={{ flex: 1, padding: '5px 0', borderRadius: 6, border: `1px solid ${col.border}`, background: col.bg, color: col.color, fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
                                Open →
                              </button>
                              <button
                                onClick={() => {
                                  dispatch({ type: 'OPEN_NEW_JOB_CARD', prefill: { customerName: owner?.name, customerId: v.customerId, vehicle: v.label } });
                                }}
                                onMouseEnter={e => { e.currentTarget.style.background = 'var(--accent,#cc0000)'; e.currentTarget.style.color = '#fff'; }}
                                onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--accent,#cc0000)'; }}
                                style={{ padding: '5px 8px', borderRadius: 999, border: '2px solid var(--accent,#cc0000)', background: 'transparent', color: 'var(--accent,#cc0000)', fontSize: 11, fontWeight: 700, cursor: 'pointer', transition: 'background .15s, color .15s' }}>
                                + Job
                              </button>
                            </div>

                            {/* Move to column dropdown */}
                            <select
                              value=""
                              onChange={e => { if (e.target.value) handleKanbanMove(v.id, e.target.value); }}
                              onClick={e => e.stopPropagation()}
                              style={{ marginTop: 6, width: '100%', padding: '4px 6px', borderRadius: 6, border: `1px solid ${col.border}`, background: 'var(--surface-soft)', color: 'var(--muted)', fontSize: 11, cursor: 'pointer' }}
                            >
                              <option value="">Move to…</option>
                              {KANBAN_COLUMNS.filter(c => c.status !== col.status).map(c => (
                                <option key={c.status} value={c.status}>{c.icon} {c.label}</option>
                              ))}
                            </select>
                          </div>
                        </div>
                      );
                    })}

                    {/* Drop hint when dragging */}
                    {kanbanDragId && kanbanDragOver !== col.status && (
                      <div style={{ border: `2px dashed ${col.border}`, borderRadius: 8, padding: '14px 0', textAlign: 'center', fontSize: 11, color: col.color, opacity: 0.6 }}>
                        Drop here to move
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 10 }}>
            {openJobs !== null
              ? "Work In Progress, Pending Customer Approval and Pending Parts follow each car's open repair order, so change the repair order's status to move a car between them. Cars with no open repair order can be dragged to Completed, Active, Returned Job or Archived."
              : 'Drag cards between columns to change status · or use the "Move to…" dropdown on each card'}
          </p>
        </div>
      )}

      {/* ══════════════════════════════════════════════════ */}
      {/* SERVICE RECORDS VIEW                              */}
      {/* ══════════════════════════════════════════════════ */}
      {viewMode === 'service' && (
        <>
          {/* Summary bar */}
          <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
            {(['In Progress', 'Pending', 'Pending Approval', 'Pending Parts', 'Active', 'Completed', 'Returned Job', 'No open jobs', 'Archived'] as StatusFilter[]).filter(s => counts[s]).map(s => {
              const c = statusColor(s);
              return (
                <div key={s} onClick={() => { setStatusFilter(s); setViewMode('list'); }} style={{ background: c.bg, border: `1px solid ${c.border}`, borderRadius: 10, padding: '10px 18px', minWidth: 110, cursor: 'pointer', transition: 'opacity .15s' }}
                  onMouseEnter={e => (e.currentTarget.style.opacity = '0.75')}
                  onMouseLeave={e => (e.currentTarget.style.opacity = '1')}
                >
                  <div style={{ fontSize: 22, fontWeight: 800, color: c.color }}>{counts[s] ?? 0}</div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: c.color, opacity: 0.75, textTransform: 'uppercase', letterSpacing: '0.06em' }}>{s}</div>
                </div>
              );
            })}
          </div>

          {filtered.length === 0 && !loading && (
            <p style={{ color: 'var(--muted)', padding: 20, textAlign: 'center' }}>No records match your filters.</p>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 14 }}>
            {filtered.map(v => (
              <ServiceRecordCard
                key={v.id}
                v={v}
                techList={techsOf(v)}
                thumbUrl={thumbs[v.id]?.[0]}
                onPhotos={() => setGalleryVehicle(v)}
                enablePhotos={enableVehiclePhotos}
              />
            ))}
          </div>
        </>
      )}

      {intakeVehicle && (
        <IntakePanel
          customer={customers.find(c => c.id === intakeVehicle.customerId) ?? null}
          customerOptions={customers}
          vehicle={intakeVehicle}
          context="vehicle"
          onClose={() => setIntakeVehicle(null)}
        />
      )}
    </>
  );
}
