'use client';

import { LINE_TYPE_OPTIONS, asLineType } from '@/lib/domain/lineType';
import { useEffect, useRef, useState } from 'react';
import { CreatedByApiBadge } from '@/components/CreatedByApiBadge';
import { useAlertFocus } from '@/lib/alerts/useAlertFocus';
import { authedFetch, AuthSessionError } from '@/lib/apiClient';
import { StorageImage } from '@/components/StorageImage';
import { signStoredUrlClient } from '@/lib/storage/signClient';
import { errorMessage } from '@/lib/errorMessage';
import { fetchMessagingChannelsStatus, type MessagingChannelsEnabled } from '@/services/messagingSecretsService';
import { SendWhatsAppButton } from '@/components/whatsapp/SendWhatsAppButton';
import { usePagination } from '@/lib/usePagination';
import { Pagination } from '@/components/Pagination';
import { useAppDispatch, useAppState } from '@/lib/store';
import { Panel } from '@/components/Panel';
import { DecimalInput } from '@/components/DecimalInput';
import { taxRateToPercent, percentToTaxRate, formatTaxPercent, taxAmount, isTaxFreeShop, newDocumentTaxRate } from '@/lib/taxRate';
import {
  fetchInvoices, createInvoice, updateInvoice, markInvoicePaid,
  deleteInvoice, nextInvoiceNumber, calculateTotals, getEffectiveTotal, formatMoney, CURRENCIES, cloneInvoice,
  type InvoiceFull, type InvoiceLine,
} from '@/services/invoiceService';
import { createPayment, reversePayment, fetchPayments, type Payment } from '@/services/paymentService';
import { fetchCustomerNames, fetchVehicles } from '@/services/vehicleService';
import { fetchCustomers } from '@/services/customerService';
import { fetchJobCards, type JobCardFull } from '@/services/jobCardService';
import { supabase } from '@/lib/supabase';
import { getShopId, getShopIds } from '@/lib/shopStore';
import { fetchPartsEstimates, deletePartsEstimate } from '@/services/partsEstimateService';
import { fetchPartsOrders, deletePartsOrder } from '@/services/partsOrderService';
import { fetchRepairOrders, deleteRepairOrder } from '@/services/repairOrderService';
import { fetchShopSettings, fetchInvoiceTerms, type ShopSettings } from '@/services/shopSettingsService';
import { useShopIdentity } from '@/lib/shops/useShopIdentity';
import { ShopIdentityCard } from '@/features/shops/ShopIdentityCard';
import { ShopIdentityBlockedDialog } from '@/features/shops/ShopIdentityBlockedDialog';
import { SHOP_IDENTITY_INCOMPLETE, type ShopIdentityField } from '@/lib/shops/shopIdentity';
import { usePlan, } from '@/lib/usePlan';
import { useFeatureFlag } from '@/components/featureFlags/FeatureFlagProvider';
import { translateLineTexts } from '@/lib/ai/translateLine';
import { needsWatermark } from '@/lib/planGate';
import { FilterPills } from '@/components/FilterPills';
import { LakTotalBox, lakRatesLabel, useLakRates } from '@/components/LakConversionBox';
import { combinedLakTotal, formatLak, lakRateCurrencies, needsLakTotal } from '@/lib/lakConversion';
import { invoiceLakGroups } from '@/lib/domain/invoiceMath';
const fmt = (d: string) => d ? new Date(d).toLocaleDateString() : '—';

// For free text written into the raw-HTML print window.
const escapePrintHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// This portal only uses these 3 currencies
const PORTAL_CURRENCIES = ['USD', 'THB', 'LAK'];

const STATUS_COLORS: Record<string, string> = {
  Draft: '#888', Sent: '#2196f3', Paid: '#4caf50', Void: '#f44336',
};

type FormLine = { note: string; description: string; laoDescription: string; qty: string; cost: string; markup: string; rate: string; currency: string; type?: string };
const EMPTY_LINE: FormLine = { type: '', note: '', description: '', laoDescription: '', qty: '1', cost: '', markup: '0', rate: '0', currency: '' };


const EMPTY_FORM = {
  invoiceNumber: '',
  customerName: '',
  customerId: '',
  vehicle: '',
  jobCardId: '',
  status: 'Draft',
  lines: [{ ...EMPTY_LINE }] as FormLine[],
  discount: 0,
  shopSupplies: 0,
  taxRate: 0,
  taxPct: 0,
  notes: '',
  dueDate: '',
  paidDate: null as string | null,
  currency: 'USD',
};

/** Compute effective line total and its currency from form lines (mirrors getEffectiveTotal logic). */
function calcFormEffectiveTotal(lines: typeof EMPTY_FORM['lines'], baseCurrency: string): { amount: number; currency: string } {
  const byCur: Record<string, number> = {};
  for (const l of lines) {
    const lc = l.currency || baseCurrency;
    const qty = Number(l.qty) || 0;
    const rate = Number(l.rate) || 0;
    byCur[lc] = (byCur[lc] ?? 0) + qty * rate;
  }
  const baseSubtotal = byCur[baseCurrency] ?? 0;
  const foreignCurs = Object.keys(byCur).filter(c => c !== baseCurrency);
  if (baseSubtotal === 0 && foreignCurs.length === 1) {
    return { amount: byCur[foreignCurs[0]], currency: foreignCurs[0] };
  }
  return { amount: baseSubtotal, currency: baseCurrency };
}

export function InvoicesView() {
  // AI pilot (D1 shops only; the server checks too). Off → the 🌐 button works exactly as before.
  const aiTranslation = useFeatureFlag('ai_translation');
  const dispatch = useAppDispatch();
  const { prefill } = useAppState();
  const { status: planStatus } = usePlan();
  const [invoices, setInvoices] = useState<InvoiceFull[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<InvoiceFull | null>(null);
  // invoice.paid carries the invoice NUMBER, which is this table's key — there
  // is no id column, and InvoiceFull.id is the number mapped through.
  useAlertFocus('invoice', invoices, inv => inv.invoiceNumber, setSelected,
    id => setError(`Invoice ${id} is not in this location's list.`));
  const [customers, setCustomers] = useState<{ id: string; name: string }[]>([]);
  const [custVehicles, setCustVehicles] = useState<{ id: string; label: string }[]>([]);
  const [filterStatus, setFilterStatus] = useState('All');
  const [search, setSearch] = useState('');
  const [shopSettings, setShopSettings] = useState<ShopSettings | null>(null);
  // Standing terms (e.g. a pickup deadline) — loaded on its own; see fetchInvoiceTerms.
  const [invoiceTerms, setInvoiceTerms] = useState('');
  /**
   * Whether this shop may put its name on a customer document.
   *
   * Asked of the server, not derived from `shopSettings` above — that object
   * substitutes "My Shop" for a missing name, so deriving readiness from it
   * would read a value that had already been invented.
   */
  const identity = useShopIdentity(getShopId());
  const [identityBlocked, setIdentityBlocked] =
    useState<{ action: string; missing?: ShopIdentityField[] } | null>(null);
  const [invoicePayments, setInvoicePayments] = useState<Payment[]>([]);
  const [allPayments, setAllPayments] = useState<Payment[]>([]);
  const printRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const ratesCache = useRef<Record<string, Record<string, number>>>({});
  const [ratesFetching, setRatesFetching] = useState(false);
  const [fullCustomers, setFullCustomers] = useState<{ id: string; name: string; email: string }[]>([]);
  const [emailModal, setEmailModal] = useState<{ invoice: InvoiceFull; email: string; originalEmail: string; customerId: string; saveEmail: boolean; sending: boolean; channel: 'email' | 'sms' | 'whatsapp' | 'line' | 'telegram' } | null>(null);
  const [channelsEnabled, setChannelsEnabled] = useState<MessagingChannelsEnabled | null>(null);
  // Autocomplete state
  const [custQuery, setCustQuery] = useState('');
  const [custOpen, setCustOpen] = useState(false);
  const custRef = useRef<HTMLDivElement>(null);
  const [allVehicles, setAllVehicles] = useState<{ id: string; label: string; customerId: string; vin?: string; plate?: string }[]>([]);
  const [vehQuery, setVehQuery] = useState('');
  const [vehOpen, setVehOpen] = useState(false);
  const vehRef = useRef<HTMLDivElement>(null);
  const [allJobCards, setAllJobCards] = useState<JobCardFull[]>([]);
  const [jcQuery, setJcQuery] = useState('');
  const [jcOpen, setJcOpen] = useState(false);
  const jcRef = useRef<HTMLDivElement>(null);
  const [addingCustomer, setAddingCustomer] = useState(false);
  const [payModal, setPayModal] = useState<{
    inv: InvoiceFull;
    total: number;
    currency: string;
    mode: 'Cash' | 'Card' | 'QR Code';
    cardType: 'Credit' | 'Debit';
    ref: string;
    saving: boolean;
  } | null>(null);
  const D1_SHOP_IDS = new Set(['38d55fae-741b-4bac-b520-f96eed65bf38', '90b72748-bf01-4456-999f-f4ba48091606']);
  const isD1Shop = D1_SHOP_IDS.has(getShopId());
  // D1 shops: every invoice also shows its total in LAK, whatever its currencies.
  // One LAK rate per currency (d1_lak_thb_rate, d1_lak_usd_rate, …), per browser;
  // with none saved, today's market rate is used.
  const lakDailyCurrencies = isD1Shop && selected ? lakRateCurrencies(invoiceLakGroups(selected)) : [];
  const {
    rateFor: lakRateFor, updateRate: updateLakRate, dailyRateFor: lakDailyRateFor, effectiveRateFor: lakEffectiveRateFor,
  } = useLakRates(lakDailyCurrencies);

  useEffect(() => {
    load();
    fetchCustomerNames().then(setCustomers).catch(() => {});
    fetchShopSettings().then(setShopSettings).catch(() => {});
    fetchInvoiceTerms().then(setInvoiceTerms);
    fetchCustomers().then(list => setFullCustomers(list.map(c => ({ id: c.id, name: c.name, email: c.email })))).catch(() => {});
    fetchPayments().then(setAllPayments).catch(() => {});
    fetchVehicles().then(v => setAllVehicles(v.map(x => ({ id: x.id, label: x.label, customerId: x.customerId, vin: x.vin, plate: x.plate })))).catch(() => {});
    fetchJobCards().then(setAllJobCards).catch(() => {});
  }, []);

  // Short display label for a payment method, e.g. "Cash", "Credit Card", "QR Code".
  function paymentMethodShortLabel(p: Payment): string {
    if (p.method === 'Bank Transfer' && p.methodDetail === 'QR Code') return 'QR Code';
    if (p.method === 'Invoice (Status Change)') return 'Manual';
    return p.methodDetail || p.method;
  }

  // Combined payment-type label for an invoice (handles the rare case of more than one payment).
  function invoicePaymentLabel(invoiceNumber: string, payments: Payment[]): string {
    const relevant = payments.filter(p => p.invoiceNumber === invoiceNumber && p.status !== 'Void' && p.status !== 'Refunded');
    if (relevant.length === 0) return '';
    return Array.from(new Set(relevant.map(paymentMethodShortLabel))).join(' + ');
  }

  // Click outside to close autocomplete dropdowns
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (custRef.current && !custRef.current.contains(e.target as Node)) setCustOpen(false);
      if (vehRef.current && !vehRef.current.contains(e.target as Node)) setVehOpen(false);
      if (jcRef.current && !jcRef.current.contains(e.target as Node)) setJcOpen(false);
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  useEffect(() => {
    function handleOpenInvoice(e: Event) {
      const { invoiceNumber } = (e as CustomEvent).detail ?? {};
      if (!invoiceNumber) return;
      setInvoices(current => {
        const found = current.find(inv => inv.invoiceNumber === invoiceNumber);
        if (found) { setSelected(found); setShowForm(false); }
        return current;
      });
    }
    window.addEventListener('open-invoice', handleOpenInvoice);
    return () => window.removeEventListener('open-invoice', handleOpenInvoice);
  }, []);

  useEffect(() => {
    if (!selected) { setInvoicePayments([]); return; }
    fetchPayments().then(all => {
      setInvoicePayments(all.filter(p =>
        p.invoiceNumber === selected.invoiceNumber &&
        p.status !== 'Void' && p.status !== 'Refunded'
      ));
    }).catch(() => {});
  }, [selected?.id]);

  // Prefill: other modules (or header button) can navigate here with optional customer data
  useEffect(() => {
    const p = prefill as Record<string, unknown> | null;
    if (!p?.customerName && !p?.openNewForm) return;
    nextInvoiceNumber().then(num => {
      setForm(f => ({
        ...f,
        invoiceNumber: num,
        customerName: (p?.customerName as string) ?? '',
        customerId: (p?.customerId as string) ?? '',
        vehicle: (p?.vehicle as string) ?? '',
        // Carries the job card through, so an invoice raised straight from a
        // job card is linked to it. The Repair Order and Estimate routes into
        // invoicing already passed this; only the direct Job Card → Invoice
        // button dropped it, which is why 0 of 28 invoices reference a job.
        jobCardId: (p?.jobCardId as string) ?? '',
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
      const data = await fetchInvoices();
      setInvoices(data);
      if (data.length > 0 && !selected) setSelected(data[0]);
    } catch (e: unknown) {
      setError('Load error: ' + (e instanceof Error ? e.message : ''));
    } finally { setLoading(false); }
  }

  function notify(msg: string) { setToast(msg); setTimeout(() => setToast(''), 3500); }

  /**
   * Leaves the operator exactly where they were, on the invoice they were
   * working on, and takes them to the form that fixes the problem.
   *
   * `refresh()` on return means the card and the gate clear the moment the
   * profile is complete, without a reload — the operator saves, comes back,
   * and Print works.
   */
  function openShopSettings() {
    setIdentityBlocked(null);
    dispatch({ type: 'SET_MODULE', module: 'settings' });
  }

  /**
   * The gate, in ONE place for both buttons.
   *
   * Print and Print/PDF both land in printInvoice, and email lands in
   * handleSendEmail. Checking in each button instead would be two more places
   * to forget — which is how three different surfaces ended up inventing three
   * different names for a shop that had none.
   *
   * Returns true when the caller should stop.
   */
  function blockedForIdentity(action: string): boolean {
    if (identity.loading || identity.ready) return false;
    setIdentityBlocked({ action });
    return true;
  }

  async function printInvoice(inv: InvoiceFull, t: ReturnType<typeof calculateTotals>, payments: Payment[]) {
    // Nothing is generated for a shop that cannot put its own name on it.
    // The invoice itself is untouched; only the output is withheld.
    if (blockedForIdentity('printed')) return;

    // Last gate before a customer sees it. An invoice that lists work but
    // totals zero is a quantity that never got filled in — printing it either
    // loses the shop the job's revenue or has to be retracted. The editor
    // warns while it is being built; this catches one that was saved anyway.
    const pricedLines = inv.lines.filter(l => (l.rate || 0) > 0);
    const { amount: effective } = getEffectiveTotal(inv);
    if (pricedLines.length > 0 && effective === 0) {
      const zeroQty = pricedLines.filter(l => (l.qty || 0) === 0).map(l => l.description || 'a line');
      const ok = confirm(
        `This invoice totals zero even though it lists priced work.\n\n` +
        (zeroQty.length
          ? `No quantity on: ${zeroQty.join(', ')}.\n\n`
          : '') +
        `Print it anyway?`,
      );
      if (!ok) return;
    }

    // The print window is raw HTML, so StorageImage cannot help here. Sign the
    // logo up front; once shop-assets is private the stored public URL would
    // print as a broken image. Falls back to the stored value on failure.
    const printLogoUrl = (await signStoredUrlClient(shopSettings?.logoUrl)) ?? shopSettings?.logoUrl ?? '';
    const fmt2 = (d: string) => d ? new Date(d).toLocaleDateString() : '—';
    const lines = inv.lines.map((line, i) => {
      const lc = line.currency || inv.currency;
      return `<tr style="background:${i % 2 === 0 ? '#fffde7' : '#fff'};border-bottom:1px solid #eee">
        <td style="padding:8px 10px;font-size:12px;color:#888">${line.note || ''}</td>
        <td style="padding:8px 10px">
          <div style="font-size:13px">${line.description}</div>
          ${line.laoDescription ? `<div style="font-size:11px;color:#888">${line.laoDescription}</div>` : ''}
        </td>
        <td style="padding:8px 10px;text-align:right;font-size:13px">${line.qty}</td>
        <td style="padding:8px 10px;text-align:right;font-size:13px">${formatMoney(line.rate, lc)}</td>
        <td style="padding:8px 10px;text-align:right;font-weight:600;font-size:13px;color:${lc !== inv.currency ? '#d97706' : '#111'}">${formatMoney(line.qty * line.rate, lc)}</td>
      </tr>`;
    }).join('');
    const foreignCursPrint = Object.keys(t.byCurrency).filter(c => c !== inv.currency);
    const allForeignPrint = t.subtotal === 0 && foreignCursPrint.length === 1;
    const effectiveCurPrint = allForeignPrint ? foreignCursPrint[0] : inv.currency;
    const effectiveTotalPrint = allForeignPrint
      ? (() => {
          const afterDiscP = Math.max(t.byCurrency[foreignCursPrint[0]] - t.discount, 0);
          const taxableP = afterDiscP + t.shopSupplies;
          return taxableP + Math.round(taxableP * inv.taxRate);
        })()
      : t.total;
    const payByCurPrint: Record<string, number> = {};
    for (const p of payments) { payByCurPrint[p.currency] = (payByCurPrint[p.currency] ?? 0) + p.amount; }
    const receivedInEffectivePrint = payByCurPrint[effectiveCurPrint] ?? 0;
    const balance = effectiveTotalPrint - receivedInEffectivePrint;
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
      <title>${inv.invoiceNumber}</title>
      <style>
        *{box-sizing:border-box;margin:0;padding:0}
        body{font-family:system-ui,sans-serif;color:#111;background:#fff;padding:28px 36px}
        table{width:100%;border-collapse:collapse}
        th{background:#f0f0f0;padding:8px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#555;font-weight:700;text-align:left}
        th:last-child,th:nth-child(3),th:nth-child(4){text-align:right}
        @media print{body{padding:14px 18px}@page{size:A4 portrait;margin:8mm 12mm}}
      </style>
    </head><body>
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:20px;padding-bottom:16px;border-bottom:3px solid #cc0000">
        <div style="display:flex;gap:12px;align-items:flex-start">
          ${printLogoUrl ? `<img src="${printLogoUrl}" style="height:64px;max-width:180px;object-fit:contain;border-radius:4px">` : ''}
          <div>
            <div style="font-size:22px;font-weight:900;color:#cc0000">${shopSettings?.companyName || 'RedlineD1'}</div>
            ${shopSettings?.tagline ? `<div style="font-size:11px;color:#666;margin-top:2px">${shopSettings.tagline}</div>` : ''}
            ${shopSettings?.address ? `<div style="font-size:11px;color:#555;margin-top:4px;white-space:pre-line">${shopSettings.address}</div>` : ''}
            ${shopSettings?.phone ? `<div style="font-size:11px;color:#555">📞 ${shopSettings.phone}</div>` : ''}
            ${shopSettings?.email ? `<div style="font-size:11px;color:#555">✉️ ${shopSettings.email}</div>` : ''}
            ${shopSettings?.website ? `<div style="font-size:11px;color:#555">🌐 ${shopSettings.website}</div>` : ''}
          </div>
        </div>
        <div style="text-align:right">
          <div style="font-size:11px;color:#888;text-transform:uppercase;letter-spacing:.1em;font-weight:700">Invoice</div>
          <div style="font-size:26px;font-weight:800;color:#111;margin-top:2px">${inv.invoiceNumber}</div>
          <div style="margin-top:6px"><span style="font-size:11px;font-weight:700;padding:3px 10px;border-radius:20px;background:${(STATUS_COLORS[inv.status]||'#888')}22;color:${STATUS_COLORS[inv.status]||'#888'}">${inv.status.toUpperCase()}${inv.status === 'Paid' && invoicePaymentLabel(inv.invoiceNumber, payments) ? ` · ${invoicePaymentLabel(inv.invoiceNumber, payments).toUpperCase()}` : ''}</span></div>
          <div style="font-size:11px;color:#666;margin-top:6px;line-height:1.7">
            Date: ${fmt2(inv.createdAt)}<br>
            ${inv.dueDate ? `Due: ${fmt2(inv.dueDate)}<br>` : ''}
            ${inv.paidDate ? `<span style="color:#4caf50;font-weight:600">Paid: ${fmt2(inv.paidDate)}</span>` : ''}
          </div>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-bottom:20px">
        <div style="background:#f8f8f8;border-radius:8px;padding:12px 16px">
          <div style="font-size:10px;font-weight:800;color:#888;text-transform:uppercase;letter-spacing:.1em;margin-bottom:6px">Bill To</div>
          <div style="font-weight:700;font-size:14px">${inv.customerName}</div>
          ${inv.vehicle ? `<div style="font-size:12px;color:#666;margin-top:3px">${inv.vehicle}</div>` : ''}
        </div>
        ${inv.jobCardId ? `<div style="background:#f8f8f8;border-radius:8px;padding:12px 16px">
          <div style="font-size:10px;font-weight:800;color:#888;text-transform:uppercase;letter-spacing:.1em;margin-bottom:6px">Reference</div>
          <div style="font-size:13px">Job Card: <strong>${inv.jobCardId}</strong></div>
        </div>` : ''}
      </div>
      <table>
        <thead><tr><th>Note / Ref</th><th>Description</th><th style="text-align:right;width:60px">Qty</th><th style="text-align:right;width:90px">Rate</th><th style="text-align:right;width:100px">Amount</th></tr></thead>
        <tbody>${inv.lines.length === 0 ? '<tr><td colspan="5" style="padding:16px;text-align:center;color:#999;font-style:italic">No line items</td></tr>' : lines}</tbody>
      </table>
      <div style="display:flex;justify-content:flex-end;margin-top:16px">
        <div style="width:260px">
          ${Object.entries(t.byCurrency).filter(([cur]) => cur !== inv.currency).map(([cur, amt]) =>
            `<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid #eee;font-size:13px;color:#d97706"><span>Subtotal (${cur})</span><span style="font-weight:600">${formatMoney(amt, cur)}</span></div>`
          ).join('')}
          ${t.subtotal > 0 ? `<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid #eee;font-size:13px;color:#444"><span>Subtotal (${inv.currency})</span><span>${formatMoney(t.subtotal, inv.currency)}</span></div>` : ''}
          ${t.discount > 0 ? (() => {
            const printForeignCurs = Object.keys(t.byCurrency).filter(c => c !== inv.currency);
            const printAllForeign = t.subtotal === 0 && printForeignCurs.length === 1;
            const discCurPrint = printAllForeign ? printForeignCurs[0] : inv.currency;
            return `<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid #eee;font-size:13px;color:#444"><span>Discount</span><span>-${formatMoney(t.discount, discCurPrint)}</span></div>`;
          })() : ''}
          ${t.shopSupplies > 0 ? `<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid #eee;font-size:13px;color:#444"><span>Shop Supplies</span><span>${formatMoney(t.shopSupplies, inv.currency)}</span></div>` : ''}
          ${(() => {
            const foreignCurs = Object.keys(t.byCurrency).filter(c => c !== inv.currency);
            const allForeign = t.subtotal === 0 && foreignCurs.length === 1;
            const displayCur = allForeign ? foreignCurs[0] : inv.currency;
            const foreignGross = allForeign ? t.byCurrency[foreignCurs[0]] : 0;
            const afterDisc = allForeign ? Math.max(foreignGross - t.discount, 0) : 0;
            const taxable = allForeign ? afterDisc + t.shopSupplies : 0;
            const printTax = allForeign ? Math.round(taxable * inv.taxRate) : t.tax;
            const displayAmt = allForeign ? taxable + printTax : t.total;
            const taxPct = formatTaxPercent(inv.taxRate);
            return `
              ${printTax > 0 ? `<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid #eee;font-size:13px;color:#444"><span>Tax / VAT (${taxPct}%)</span><span>+${formatMoney(printTax, displayCur)}</span></div>` : ''}
              <div style="display:flex;justify-content:space-between;padding:10px 0 4px;font-weight:800;font-size:18px;border-top:2px solid #cc0000;margin-top:4px"><span>Total (${displayCur})</span><span style="color:#cc0000">${formatMoney(displayAmt, displayCur)}</span></div>
            `;
          })()}
          ${(() => {
            // Total in LAK — D1 shops only, once every currency has a rate
            const lakGroups = invoiceLakGroups(inv);
            if (!isD1Shop || !needsLakTotal(lakGroups)) return '';
            const lakTotal = combinedLakTotal(lakGroups, lakEffectiveRateFor).total;
            if (lakTotal === null) return '';
            return `<div style="margin-top:8px;padding:8px 12px;background:#fffbeb;border:1px solid #fcd34d;border-radius:6px"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px"><span style="font-size:12px;color:#92400e;font-weight:700">≈ Total in LAK / ລວມທັງໝົດເປັນເງິນກີບ</span><span style="font-size:16px;font-weight:800;color:#b45309">${formatLak(lakTotal)}</span></div><div style="font-size:11px;color:#92400e;margin-top:2px">${lakRatesLabel(lakGroups, lakEffectiveRateFor)}</div></div>`;
          })()}
          ${Object.keys(payByCurPrint).length > 0 ? `
          ${Object.entries(payByCurPrint).map(([cur, amt]) =>
            `<div style="display:flex;justify-content:space-between;padding:4px 0;font-size:13px;border-bottom:1px solid #eee"><span style="color:#4caf50;font-weight:600">Amount Received${cur !== effectiveCurPrint ? ` (${cur})` : ''}</span><span style="color:#4caf50;font-weight:600">-${formatMoney(amt, cur)}</span></div>`
          ).join('')}
          <div style="display:flex;justify-content:space-between;padding:8px 0 4px;font-weight:700;font-size:15px"><span style="color:${balance<=0?'#4caf50':'#cc0000'}">Balance Due</span><span style="color:${balance<=0?'#4caf50':'#cc0000'}">${balance<=0?'PAID IN FULL':formatMoney(balance,effectiveCurPrint)}</span></div>
          ` : ''}
        </div>
      </div>
      ${inv.notes ? `<div style="margin-top:18px;padding-top:14px;border-top:1px solid #eee"><div style="font-size:10px;font-weight:700;color:#888;text-transform:uppercase;letter-spacing:.06em;margin-bottom:5px">Notes</div><p style="font-size:13px;color:#555;line-height:1.6">${inv.notes}</p></div>` : ''}
      ${invoiceTerms.trim() ? `<div style="margin-top:14px;padding:10px 14px;border:1px solid #cc000055;border-left:4px solid #cc0000;border-radius:6px;background:#fff8f8"><div style="font-size:10px;font-weight:700;color:#cc0000;text-transform:uppercase;letter-spacing:.06em;margin-bottom:5px">Terms</div><p style="font-size:13px;color:#333;line-height:1.6;white-space:pre-line">${escapePrintHtml(invoiceTerms.trim())}</p></div>` : ''}
      <div style="margin-top:32px;padding-top:14px;border-top:1px solid #eee;text-align:center;font-size:11px;color:#aaa">
        Thank you for your business — ${shopSettings?.companyName || 'RedlineD1'}<br>
        ${[shopSettings?.phone, shopSettings?.email].filter(Boolean).join(' · ')}
      </div>
      ${needsWatermark(planStatus) ? `<div style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;z-index:9999"><div style="transform:rotate(-45deg);font-size:72px;font-weight:900;color:rgba(204,0,0,0.07);font-family:system-ui,sans-serif;white-space:nowrap;letter-spacing:-2px">REDLINED1</div></div>` : ''}
    </body></html>`;
    const w = window.open('', '_blank', 'width=800,height=900');
    if (!w) return;
    w.document.write(html);
    w.document.close();
    w.onload = () => { w.focus(); w.print(); };
  }

  async function addNewCustomer(name: string) {
    setAddingCustomer(true);
    try {
      const shopId = getShopId();
      const { data, error } = await supabase.from('customers').insert({ shop_id: shopId, name }).select('id, name').single();
      if (error) throw error;
      setCustomers(prev => [...prev, { id: data.id, name: data.name }]);
      setForm(f => ({ ...f, customerId: data.id, customerName: data.name }));
      setCustQuery(data.name);
      setCustOpen(false);
      notify(`Customer "${name}" created.`);
    } catch (e) {
      setError('Failed to add customer: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setAddingCustomer(false);
    }
  }

  async function openNewForm() {
    const num = await nextInvoiceNumber();
    const defaultCurrency = isD1Shop ? 'THB' : 'USD';
    // The shop's default tax rate from Settings, as every other path that
    // raises an invoice already does (repair orders, job cards).
    const taxRate = newDocumentTaxRate(getShopId(), shopSettings?.defaultTaxRate ?? 0);
    setForm({ ...EMPTY_FORM, invoiceNumber: num, lines: [{ ...EMPTY_LINE }], currency: defaultCurrency, taxRate, taxPct: taxRateToPercent(taxRate) });
    setCustVehicles([]);
    setCustQuery(''); setVehQuery(''); setJcQuery('');
    setEditingId(null);
    setShowForm(true);
    setSelected(null);
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }

  function openEditForm(inv: InvoiceFull) {
    setCustQuery(inv.customerName || '');
    setVehQuery(inv.vehicle || '');
    setJcQuery(inv.jobCardId || '');
    setForm({
      invoiceNumber: inv.invoiceNumber,
      customerName: inv.customerName,
      customerId: inv.customerId,
      vehicle: inv.vehicle,
      jobCardId: inv.jobCardId,
      status: inv.status,
      lines: inv.lines.length > 0
        ? inv.lines.map(l => {
            // If cost not saved in DB but rate+markup exist, back-calculate cost so markup changes work
            let costStr = '';
            if (l.cost != null) {
              costStr = String(l.cost);
            } else if (l.rate) {
              const mk = l.markup ?? 0;
              costStr = String(+(l.rate / (1 + mk / 100)).toFixed(2));
            }
            return { type: l.type || '', note: l.note || '', description: l.description || '', laoDescription: l.laoDescription || '', qty: String(l.qty), cost: costStr, markup: l.markup != null ? String(l.markup) : '0', rate: String(l.rate), currency: l.currency || '' };
          })
        : [{ ...EMPTY_LINE }],
      discount: inv.discount,
      shopSupplies: inv.shopSupplies,
      taxRate: inv.taxRate,
      taxPct: taxRateToPercent(inv.taxRate),
      notes: inv.notes,
      dueDate: inv.dueDate || '',
      paidDate: inv.paidDate,
      currency: inv.currency || 'USD',
    });
    setEditingId(inv.id);
    setShowForm(true);
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    // Load vehicles for the existing customer
    setCustVehicles([]);
    if (inv.customerId) {
      supabase.from('vehicles').select('id, label').in('shop_id', getShopIds()).eq('customer_id', inv.customerId).order('label').limit(500)
        .then(({ data }) => setCustVehicles(data ?? []));
    }
  }

  async function getRate(from: string, to: string): Promise<number> {
    if (!from || !to || from === to) return 1;
    if (ratesCache.current[from]?.[to] != null) return ratesCache.current[from][to];
    try {
      setRatesFetching(true);
      const res = await fetch(`https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/${from.toLowerCase()}.json`);
      const data = await res.json();
      const rates: Record<string, number> = data[from.toLowerCase()] ?? {};
      ratesCache.current[from] = rates;
      return rates[to.toLowerCase()] ?? 1;
    } catch { return 1; }
    finally { setRatesFetching(false); }
  }

  async function setLine(i: number, field: keyof FormLine, value: string) {
    if (!form.lines[i]) return;
    // First pass: update the changed field immediately so the UI reflects it
    setForm(f => ({ ...f, lines: f.lines.map((l, idx) => idx !== i ? l : { ...l, [field]: value }) }));
    if (field === 'cost' || field === 'markup' || field === 'currency') {
      // Read from current form state (not stale snapshot) using latest lines
      const currentLine = form.lines[i];
      const costRaw = field === 'cost' ? value : currentLine.cost;
      const cost = parseFloat(costRaw);
      const markup = parseFloat(field === 'markup' ? value : currentLine.markup);
      const pct = isNaN(markup) ? 0 : markup;

      // Only an EMPTY or unparseable cost clears the rate.
      //
      // This used to be `if (!cost || cost <= 0)`, which caught three very
      // different things: empty, zero, and negative. A negative cost is how a
      // deposit, refund or goodwill credit is entered, and zeroing its rate
      // silently dropped it from every total — the line rendered as "—" and
      // the invoice billed the customer for money they had already paid.
      // Reported with a THB 6,000 deposit that vanished from a THB 12,000
      // invoice.
      //
      // Zero is also legitimate: a no-charge line documents work performed at
      // no cost, and it should keep its rate of 0 rather than be treated as
      // an unfinished edit.
      if (costRaw.trim() === '' || isNaN(cost)) {
        if (field === 'cost') {
          setForm(f => ({ ...f, lines: f.lines.map((l, idx) => idx !== i ? l : { ...l, [field]: value, rate: '0' }) }));
        }
        return;
      }
      const billingCur = field === 'currency' ? (value || form.currency) : (currentLine.currency || form.currency);
      const fx = await getRate(form.currency, billingCur);
      const rate = +(cost * fx * (1 + pct / 100)).toFixed(2);
      setForm(f => ({ ...f, lines: f.lines.map((l, idx) => idx !== i ? l : { ...l, [field]: value, rate: String(rate) }) }));
    }
  }

  function addLine() {
    setForm(f => ({ ...f, lines: [...f.lines, { ...EMPTY_LINE }] }));
  }

  function removeLine(i: number) {
    setForm(f => ({ ...f, lines: f.lines.filter((_, idx) => idx !== i) }));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!form.customerName) return setError('Customer name is required.');
    if (!form.invoiceNumber) return setError('Invoice number is required.');
    setSaving(true);
    setError('');
    const parsedLines: InvoiceLine[] = form.lines.map(l => {
      const cost = parseFloat(l.cost);
      const markup = parseFloat(l.markup);
      const type = asLineType(l.type);
      return {
        ...(type ? { type } : {}),
        note: l.note,
        description: l.description,
        ...(l.laoDescription ? { laoDescription: l.laoDescription } : {}),
        qty: parseFloat(l.qty) || 0,
        rate: parseFloat(l.rate) || 0,
        ...(isNaN(cost) ? {} : { cost }),
        ...(isNaN(markup) ? {} : { markup }),
        ...(l.currency ? { currency: l.currency } : {}),
      };
    });
    try {
      // Discount is entered directly as a currency amount now; tax stays percentage-based.
      const { amount: effLineTotal } = calcFormEffectiveTotal(form.lines, form.currency);
      const computedDiscount = Math.min(Number(form.discount) || 0, effLineTotal);
      const computedTaxRate = percentToTaxRate(form.taxPct);
      if (editingId) {
        // Update existing invoice
        await updateInvoice(editingId, {
          customerName: form.customerName,
          customerId: form.customerId,
          vehicle: form.vehicle,
          jobCardId: form.jobCardId,
          status: form.status,
          lines: parsedLines,
          discount: computedDiscount,
          shopSupplies: form.shopSupplies,
          taxRate: computedTaxRate,
          notes: form.notes,
          dueDate: form.dueDate,
          currency: form.currency,
        });
        const updated: InvoiceFull = {
          ...selected!,
          ...form,
          discount: computedDiscount,
          taxRate: computedTaxRate,
          lines: parsedLines,
          id: editingId,
          createdAt: selected?.createdAt ?? '',
        };
        setInvoices(prev => prev.map(i => i.id === editingId ? updated : i));
        setSelected(updated);
        setShowForm(false);
        setEditingId(null);
        notify(`Invoice ${form.invoiceNumber} updated.`);
      } else {
        // Create new invoice
        const saved = await createInvoice({ ...form, discount: computedDiscount, taxRate: computedTaxRate, lines: parsedLines });
        setInvoices(prev => [saved, ...prev]);
        setSelected(saved);
        setShowForm(false);
        notify(`Invoice ${saved.invoiceNumber} created.`);
      }
    } catch (e: unknown) {
      setError('Save failed: ' + (e instanceof Error ? e.message : ''));
    } finally { setSaving(false); }
  }

  async function triggerPaidCleanup(inv: InvoiceFull) {
    try {
      const [allOrders, allQuotations, allROs] = await Promise.all([
        fetchPartsOrders(),
        fetchPartsEstimates(),
        fetchRepairOrders(),
      ]);
      const cn = inv.customerName?.toLowerCase() ?? '';
      const vh = inv.vehicle?.toLowerCase() ?? '';
      const matchOrders = allOrders.filter(o =>
        o.customerName?.toLowerCase() === cn && (!vh || o.vehicle?.toLowerCase() === vh)
      );
      const matchQuotations = allQuotations.filter(q =>
        q.customerName?.toLowerCase() === cn && (!vh || q.vehicle?.toLowerCase() === vh)
      );
      const linkedROs = allROs.filter(ro =>
        (ro.invoiceNumber === inv.invoiceNumber) ||
        (ro.customerName?.toLowerCase() === cn && (!vh || ro.vehicle?.toLowerCase() === vh) && ro.status !== 'Void')
      );
      await Promise.all([
        ...matchOrders.map(o => deletePartsOrder(o.id)),
        ...matchQuotations.map(q => deletePartsEstimate(q.id)),
        ...linkedROs.map(ro => deleteRepairOrder(ro.id)),
      ]);
      const partsCount = matchOrders.length + matchQuotations.length;
      const roCount = linkedROs.length;
      const parts = partsCount > 0 ? `${partsCount} parts record${partsCount !== 1 ? 's' : ''}` : '';
      const ros = roCount > 0 ? `${roCount} repair order${roCount !== 1 ? 's' : ''}` : '';
      if (parts || ros) notify(`Auto-cleaned: ${[parts, ros].filter(Boolean).join(', ')} removed — ${inv.invoiceNumber} paid.`);
    } catch { /* silent — cleanup is best-effort */ }
  }

  function openPayModal(inv: InvoiceFull) {
    const { amount, currency } = getEffectiveTotal(inv);
    setPayModal({ inv, total: amount, currency, mode: 'Cash', cardType: 'Credit', ref: '', saving: false });
  }

  async function handlePayConfirm() {
    if (!payModal) return;
    const { inv, total, currency, mode, cardType, ref } = payModal;
    setPayModal(m => m ? { ...m, saving: true } : null);
    try {
      const paidDate = new Date().toISOString();
      await markInvoicePaid(inv.id);
      const base = { invoiceNumber: inv.invoiceNumber, customerName: inv.customerName, customerId: inv.customerId, status: 'Recorded' as const, currency, referenceNumber: ref, paymentDate: paidDate };
      let recorded: Payment;
      if (mode === 'Cash') {
        recorded = await createPayment({ ...base, amount: total, method: 'Cash', methodDetail: '', notes: `Cash payment — ${inv.invoiceNumber}` });
      } else if (mode === 'QR Code') {
        recorded = await createPayment({ ...base, amount: total, method: 'Bank Transfer', methodDetail: 'QR Code', notes: `QR Code transfer — ${inv.invoiceNumber}${ref ? ` Ref: ${ref}` : ''}` });
      } else {
        recorded = await createPayment({ ...base, amount: total, method: cardType === 'Debit' ? 'Debit Card' : 'Credit Card', methodDetail: `${cardType} Card`, notes: `${cardType} card payment — ${inv.invoiceNumber}${ref ? ` Ref: ${ref}` : ''}` });
      }
      setAllPayments(prev => [recorded, ...prev]);
      setInvoicePayments(prev => [recorded, ...prev]);
      const updated = { ...inv, status: 'Paid', paidDate };
      setInvoices(prev => prev.map(i => i.id === inv.id ? updated : i));
      setSelected(updated);
      const label = mode === 'Card' ? `${cardType} Card ${formatMoney(total, currency)}` : `${mode} ${formatMoney(total, currency)}`;
      notify(`${inv.invoiceNumber} paid — ${label}`);
      setPayModal(null);
      triggerPaidCleanup(inv);
    } catch (e: unknown) {
      // errorMessage rather than an instanceof Error check: Supabase throws
      // plain objects, so every database failure fell into the generic branch
      // and the real reason was replaced with this sentence. Reported as
      // "PAYMENT FAILED" with nothing else, while the database had been
      // saying something specific the whole time.
      setError(errorMessage(e, 'Payment failed'));
      setPayModal(m => m ? { ...m, saving: false } : null);
    }
  }

  async function handleMarkPaid(inv: InvoiceFull) {
    openPayModal(inv);
  }

  async function handleVoidPayment(paymentId: string) {
    // Reversed rather than removed. The entry stays and its opposite cancels
    // it, so what the customer actually paid — and what was later taken back —
    // both remain answerable against a bank statement.
    const reason = window.prompt('Why is this payment being reversed?')?.trim();
    if (!reason) return;
    try {
      const reversal = await reversePayment(paymentId, reason);
      setInvoicePayments(prev => [reversal, ...prev]);
      setAllPayments(prev => [reversal, ...prev]);
      notify('Payment reversed.');
    } catch (e) { setError(errorMessage(e, 'Failed to reverse payment.')); }
  }

  async function handleStatusChange(inv: InvoiceFull, status: string) {
    try {
      const paidDate = status === 'Paid' ? new Date().toISOString() : undefined;
      await updateInvoice(inv.id, { status, ...(paidDate ? { paidDate } : {}) });
      if (status === 'Paid' && inv.status !== 'Paid') {
        const { amount: total, currency: payCurrency } = getEffectiveTotal(inv);
        const recorded = await createPayment({
          invoiceNumber: inv.invoiceNumber,
          customerName: inv.customerName,
          customerId: inv.customerId,
          amount: total,
          method: 'Invoice (Status Change)',
          methodDetail: '',
          status: 'Recorded',
          notes: `Auto-recorded when ${inv.invoiceNumber} set to Paid`,
          currency: payCurrency,
          referenceNumber: '',
          paymentDate: paidDate!,
        });
        setAllPayments(prev => [recorded, ...prev]);
        if (selected?.id === inv.id) setInvoicePayments(prev => [recorded, ...prev]);
        triggerPaidCleanup(inv);
      }
      const updated = { ...inv, status, ...(paidDate ? { paidDate } : {}) };
      setInvoices(prev => prev.map(i => i.id === inv.id ? updated : i));
      if (selected?.id === inv.id) setSelected(updated);
      notify(status === 'Paid' ? `${inv.invoiceNumber} marked paid. Payment recorded.` : `Status updated to ${status}.`);
    } catch (e: unknown) { setError((e instanceof Error ? e.message : '')); }
  }

  function openEmailModal(inv: InvoiceFull) {
    const match = fullCustomers.find(c =>
      (inv.customerId && c.id === inv.customerId) ||
      c.name.toLowerCase() === inv.customerName?.toLowerCase()
    );
    const existingEmail = match?.email ?? '';
    setEmailModal({ invoice: inv, email: existingEmail, originalEmail: existingEmail, customerId: match?.id ?? inv.customerId ?? '', saveEmail: false, sending: false, channel: 'email' });
    // Enabled-only channel status (owner/manager/advisor) — never secrets or
    // configured flags. LINE/Telegram always come back false; see
    // app/api/messaging-channels-status.
    fetchMessagingChannelsStatus(getShopId()).then(setChannelsEnabled).catch(() => setChannelsEnabled(null));
  }

  async function handleSendEmail() {
    if (!emailModal) return;
    if (blockedForIdentity('sent')) return;
    setEmailModal(m => m ? { ...m, sending: true } : null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token ?? '';
      const shopId = getShopId();
      const isNewEmail = emailModal.email !== emailModal.originalEmail;
      const res = await fetch('/api/send-document', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          type: 'invoice',
          documentId: emailModal.invoice.id,
          shopId,
          email: emailModal.email,
          isWatermarked: needsWatermark(planStatus),
          saveEmail: emailModal.saveEmail && isNewEmail && !!emailModal.customerId,
          customerId: emailModal.customerId,
        }),
      });
      const json = await res.json() as {
        sentTo?: string; emailSaved?: boolean; error?: string;
        code?: string; missingFields?: ShopIdentityField[];
      };

      /**
       * The server is the authority, and it can disagree with the browser.
       *
       * The client check above uses an answer fetched when the view loaded. If
       * the profile changed since — or someone reached this by other means —
       * the route still refuses, and the operator gets the same explanation
       * rather than a raw error string. `refresh()` re-syncs the stale copy.
       */
      if (res.status === 409 && json.code === SHOP_IDENTITY_INCOMPLETE) {
        setEmailModal(m => m ? { ...m, sending: false } : null);
        identity.refresh();
        setIdentityBlocked({ action: 'sent', missing: json.missingFields });
        return;
      }

      if (!res.ok) throw new Error(json.error);
      const wantSave = emailModal.saveEmail && isNewEmail && !!emailModal.customerId;
      let emailSaved = json.emailSaved ?? false;
      // Client-side fallback: if API save failed (service role key issue), try direct update
      if (wantSave && !emailSaved && emailModal.customerId) {
        try {
          const { error: saveErr } = await supabase
            .from('customers')
            .update({ email: emailModal.email })
            .eq('id', emailModal.customerId);
          if (!saveErr) emailSaved = true;
        } catch { /* ignore */ }
      }
      notify(`Invoice emailed to ${json.sentTo}${emailSaved ? ' · email saved to customer record' : ''}`);
      if (emailSaved && emailModal.customerId) {
        setFullCustomers(prev => prev.map(c => c.id === emailModal.customerId ? { ...c, email: emailModal.email } : c));
      }
      setEmailModal(null);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to send email');
      setEmailModal(m => m ? { ...m, sending: false } : null);
    }
  }

  async function handleSendMessage() {
    if (!emailModal || emailModal.channel === 'email') return;
    setEmailModal(m => m ? { ...m, sending: true } : null);
    try {
      const shopId = getShopId();
      const inv = emailModal.invoice;
      const t = calculateTotals(inv);
      const eff = getEffectiveTotal(inv);
      const res = await authedFetch('/api/send-message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: emailModal.channel,
          shopId,
          // The recipient is resolved server-side from this resource — the
          // API no longer accepts a caller-supplied destination at all.
          resourceType: 'invoice',
          resourceId: inv.id,
          doc: {
            type: 'invoice',
            number: inv.invoiceNumber,
            customerName: inv.customerName,
            vehicle: inv.vehicle,
            total: `${eff.currency} ${eff.amount.toFixed(2)}`,
            status: inv.status,
            shopName: shopSettings?.companyName ?? 'My Shop',
            shopPhone: shopSettings?.phone,
          },
        }),
      });
      const json = await res.json() as { success?: boolean; error?: string };
      if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
      notify(`Invoice sent via ${emailModal.channel.toUpperCase()}`);
      setEmailModal(null);
      void t;
    } catch (e: unknown) {
      setError(e instanceof AuthSessionError ? e.message : e instanceof Error ? e.message : 'Failed to send message');
      setEmailModal(m => m ? { ...m, sending: false } : null);
    }
  }

  async function handleVoid(inv: InvoiceFull) {
    if (!confirm(`Void ${inv.invoiceNumber}? This cancels the invoice.`)) return;
    await handleStatusChange(inv, 'Void');
  }

  async function handleDelete(inv: InvoiceFull) {
    if (!confirm(`Delete ${inv.invoiceNumber}? This cannot be undone.`)) return;
    try {
      await deleteInvoice(inv.id);
      setInvoices(prev => prev.filter(i => i.id !== inv.id));
      if (selected?.id === inv.id) setSelected(invoices.find(i => i.id !== inv.id) ?? null);
      notify(`${inv.invoiceNumber} deleted.`);
    } catch (e: unknown) { setError((e instanceof Error ? e.message : '')); }
  }

  async function handleCloneInvoice(inv: InvoiceFull) {
    try {
      const cloned = await cloneInvoice(inv);
      setInvoices(prev => [cloned, ...prev]);
      setSelected(cloned);
      notify(`Cloned → ${cloned.invoiceNumber} (Draft)`);
    } catch (e: unknown) { setError((e instanceof Error ? e.message : 'Clone failed')); }
  }


  const filtered = invoices.filter(inv => {
    const matchStatus = filterStatus === 'All' || inv.status === filterStatus;
    const matchSearch = !search || [inv.invoiceNumber, inv.customerName, inv.vehicle]
      .some(v => v.toLowerCase().includes(search.toLowerCase()));
    return matchStatus && matchSearch;
  });

  const invPage = usePagination(filtered, { pageSize: 25 });

  const totals = selected ? calculateTotals(selected) : null;

  // Summary stats — grouped by effective currency (handles all-foreign-currency invoices)
  const revenueByCurrency = invoices
    .filter(i => i.status === 'Paid')
    .reduce<Record<string, number>>((acc, i) => {
      const { amount, currency } = getEffectiveTotal(i);
      acc[currency] = (acc[currency] ?? 0) + amount;
      return acc;
    }, {});
  // Outstanding = all unpaid, non-void invoices (Draft + Sent)
  const outstandingByCurrency = invoices
    .filter(i => i.status !== 'Paid' && i.status !== 'Void')
    .reduce<Record<string, number>>((acc, i) => {
      const { amount, currency } = getEffectiveTotal(i);
      acc[currency] = (acc[currency] ?? 0) + amount;
      return acc;
    }, {});
  const draftCount = invoices.filter(i => i.status === 'Draft').length;

  return (
    <>
      <style>{`@keyframes clonePulse{0%,100%{box-shadow:0 2px 8px rgba(255,107,0,0.45)}50%{box-shadow:0 4px 20px rgba(255,107,0,0.75),0 0 0 4px rgba(255,107,0,0.15)}}`}</style>
      {toast && <div className="toast toast-visible">{toast}</div>}

      {/* Above the list, where it is seen before a document is attempted
          rather than after it is refused. Renders nothing once the profile is
          complete, and nothing for a role that could not fix it. */}
      <ShopIdentityCard
        missingFields={identity.missingFields}
        role={identity.role}
        loading={identity.loading}
        onOpenSettings={openShopSettings}
      />

      <ShopIdentityBlockedDialog
        open={identityBlocked !== null}
        missingFields={identityBlocked?.missing ?? identity.missingFields}
        role={identity.role}
        action={identityBlocked?.action ?? 'produced'}
        onClose={() => setIdentityBlocked(null)}
        onOpenSettings={openShopSettings}
      />

      {/* Stats */}
      <div className="grid cols-4" style={{ marginBottom: 16 }}>
        <div className="card card-hero" style={{ padding: 16 }}>
          <div style={{ fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Total Invoices</div>
          <div style={{ fontSize: 28, fontWeight: 700 }}>{invoices.length}</div>
        </div>
        <div className="card card-hero" style={{ padding: 16 }}>
          <div style={{ fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Revenue (Paid)</div>
          {Object.keys(revenueByCurrency).length === 0
            ? <div style={{ fontSize: 22, fontWeight: 700, color: '#4caf50' }}>$0</div>
            : Object.entries(revenueByCurrency).map(([cur, amt]) => (
                <div key={cur} style={{ fontSize: 22, fontWeight: 700, color: '#4caf50', lineHeight: 1.3 }}>{formatMoney(amt, cur)}</div>
              ))
          }
        </div>
        <div className="card card-hero" style={{ padding: 16 }}>
          <div style={{ fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Outstanding</div>
          {Object.keys(outstandingByCurrency).length === 0
            ? <div style={{ fontSize: 22, fontWeight: 700, color: '#2196f3' }}>$0</div>
            : Object.entries(outstandingByCurrency).map(([cur, amt]) => (
                <div key={cur} style={{ fontSize: 22, fontWeight: 700, color: '#2196f3', lineHeight: 1.3 }}>{formatMoney(amt, cur)}</div>
              ))
          }
        </div>
        <div className="card card-hero" style={{ padding: 16 }}>
          <div style={{ fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Drafts</div>
          <div style={{ fontSize: 28, fontWeight: 700 }}>{draftCount}</div>
        </div>
      </div>

      {error && (
        <p style={{ color: 'var(--danger)', padding: '10px 14px', background: '#fff0f0', borderRadius: 6, marginBottom: 12 }}>
          {error} <button onClick={() => setError('')} style={{ marginLeft: 8, background: 'none', border: 'none', cursor: 'pointer', color: 'var(--danger)' }}>✕</button>
        </p>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: 16, alignItems: 'start' }}>

        {/* ── Left: Invoice List ── */}
        <Panel title="Invoices" hint="Click an invoice to view details">
          {/* Most Recent banner — hidden when form is open */}
          {!showForm && invoices.length > 0 && (
            <div
              onClick={() => { setSelected(invoices[0]); setShowForm(false); }}
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', borderRadius: 10, background: 'rgba(204,0,0,0.07)', border: '1px solid rgba(204,0,0,0.25)', marginBottom: 12, cursor: 'pointer' }}
            >
              <div>
                <span className="section-label" style={{ display: 'inline-block' }}>⚡ Most Recent</span>
                <div style={{ fontSize: 14, fontWeight: 600, marginTop: 2 }}>{invoices[0].invoiceNumber} — {invoices[0].customerName}</div>
                <div style={{ fontSize: 12, color: 'var(--muted)' }}>{invoices[0].vehicle} · {fmt(invoices[0].createdAt)}</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontWeight: 700 }}>{(() => { const e = getEffectiveTotal(invoices[0]); return formatMoney(e.amount, e.currency); })()}</div>
                <span style={{ fontSize: 11, fontWeight: 700, color: STATUS_COLORS[invoices[0].status] || '#888' }}>
                  {invoices[0].status}{invoices[0].status === 'Paid' && invoicePaymentLabel(invoices[0].invoiceNumber, allPayments) ? ` · ${invoicePaymentLabel(invoices[0].invoiceNumber, allPayments)}` : ''}
                </span>
              </div>
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search…" className="search" style={{ flex: 1, minWidth: 120 }} />
            <button className="btn btn-primary" onClick={openNewForm}>+ New</button>
          </div>
          <div style={{ marginBottom: 14 }}>
            <FilterPills statuses={['All', 'Draft', 'Sent', 'Paid', 'Void']} active={filterStatus} onChange={setFilterStatus} />
          </div>

          {showForm && (
            <form ref={formRef} onSubmit={handleSave} style={{ background: 'var(--surface-soft)', border: '1px solid var(--line)', borderRadius: 10, padding: 18, marginBottom: 14 }}>
              <h3 style={{ margin: '0 0 14px', fontSize: 15 }}>{editingId ? `✏️ Edit ${form.invoiceNumber}` : 'New Invoice'}</h3>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
                <div className="login-field">
                  <label>Invoice #</label>
                  <input value={form.invoiceNumber} onChange={e => setForm(f => ({ ...f, invoiceNumber: e.target.value }))} required readOnly={!!editingId} style={editingId ? { opacity: 0.6 } : {}} />
                </div>
                <div className="login-field">
                  <label>Status</label>
                  <select value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)' }}>
                    {['Draft', 'Sent', 'Paid', 'Void'].map(s => <option key={s}>{s}</option>)}
                  </select>
                </div>

                {/* Customer autocomplete */}
                <div className="login-field" style={{ gridColumn: '1 / -1', position: 'relative' }} ref={custRef}>
                  <label>Customer</label>
                  <input
                    value={custQuery}
                    onChange={e => {
                      setCustQuery(e.target.value);
                      setForm(f => ({ ...f, customerName: e.target.value, customerId: '' }));
                      setCustOpen(true);
                    }}
                    onFocus={() => setCustOpen(true)}
                    placeholder="Type to search customers…"
                    required
                    autoComplete="off"
                    style={{ border: `1px solid ${custOpen ? 'var(--accent)' : 'var(--line)'}`, borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)', width: '100%', boxSizing: 'border-box' }}
                  />
                  {form.customerId && <div style={{ fontSize: 11, color: '#4caf50', marginTop: 3 }}>✓ Matched: {form.customerName}</div>}
                  {custOpen && custQuery.length > 0 && (() => {
                    const q = custQuery.toLowerCase();
                    const matches = customers.filter(c => c.name.toLowerCase().includes(q)).slice(0, 10);
                    const exactMatch = customers.some(c => c.name.toLowerCase() === q);
                    return (
                      <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 200, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: '0 6px 24px rgba(0,0,0,0.14)', maxHeight: 220, overflowY: 'auto', marginTop: 2 }}>
                        {matches.map(c => (
                          <div key={c.id}
                            onMouseDown={async () => {
                              setForm(f => ({ ...f, customerId: c.id, customerName: c.name, vehicle: '' }));
                              setCustQuery(c.name);
                              setCustOpen(false);
                              setVehQuery('');
                              setCustVehicles([]);
                              const { data } = await supabase.from('vehicles').select('id, label').in('shop_id', getShopIds()).eq('customer_id', c.id).order('label').limit(500);
                              setCustVehicles(data ?? []);
                            }}
                            style={{ padding: '9px 14px', cursor: 'pointer', fontSize: 13, borderBottom: '1px solid var(--line)' }}
                            onMouseEnter={e => (e.currentTarget.style.background = 'rgba(204,0,0,0.06)')}
                            onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                          >{c.name}</div>
                        ))}
                        {!exactMatch && (
                          <div
                            onMouseDown={() => addNewCustomer(custQuery)}
                            style={{ padding: '9px 14px', cursor: 'pointer', fontSize: 13, color: 'var(--accent)', fontWeight: 600, opacity: addingCustomer ? 0.5 : 1 }}
                            onMouseEnter={e => (e.currentTarget.style.background = 'rgba(204,0,0,0.06)')}
                            onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                          >{addingCustomer ? '⏳ Adding…' : `+ Add "${custQuery}" as new customer`}</div>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* Vehicle autocomplete */}
                <div className="login-field" style={{ gridColumn: '1 / -1', position: 'relative' }} ref={vehRef}>
                  <label>Vehicle <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--muted)' }}>— search by year, make, model, VIN, or plate</span></label>
                  <input
                    value={vehQuery}
                    onChange={e => { setVehQuery(e.target.value); setForm(f => ({ ...f, vehicle: e.target.value })); setVehOpen(true); }}
                    onFocus={() => setVehOpen(true)}
                    placeholder="e.g. 2022 Ford F-150, KNHMF37AB…, ABC-1234"
                    autoComplete="off"
                    style={{ border: `1px solid ${vehOpen ? 'var(--accent)' : 'var(--line)'}`, borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)', width: '100%', boxSizing: 'border-box' }}
                  />
                  {vehOpen && vehQuery.length > 0 && (() => {
                    const q = vehQuery.toLowerCase();
                    const pool = form.customerId ? custVehicles.map(v => ({ ...v, customerId: form.customerId, vin: '', plate: '' })) : allVehicles;
                    const matches = pool.filter(v => {
                      return (v.label ?? '').toLowerCase().includes(q) || ((v as { vin?: string }).vin ?? '').toLowerCase().includes(q) || ((v as { plate?: string }).plate ?? '').toLowerCase().includes(q);
                    }).slice(0, 10);
                    if (matches.length === 0) return null;
                    return (
                      <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 200, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: '0 6px 24px rgba(0,0,0,0.14)', maxHeight: 260, overflowY: 'auto', marginTop: 2 }}>
                        {matches.map(v => {
                          const owner = customers.find(c => c.id === v.customerId);
                          return (
                            <div key={v.id}
                              onMouseDown={() => {
                                setForm(f => ({ ...f, vehicle: v.label }));
                                setVehQuery(v.label);
                                setVehOpen(false);
                                if (!form.customerId && owner) {
                                  setForm(f => ({ ...f, vehicle: v.label, customerId: owner.id, customerName: owner.name }));
                                  setCustQuery(owner.name);
                                }
                              }}
                              style={{ padding: '9px 14px', cursor: 'pointer', fontSize: 13, borderBottom: '1px solid var(--line)' }}
                              onMouseEnter={e => (e.currentTarget.style.background = 'rgba(204,0,0,0.06)')}
                              onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                            >
                              <div style={{ fontWeight: 600 }}>{v.label}</div>
                              <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 1 }}>
                                {owner ? `${owner.name} · ` : ''}{(v as { vin?: string }).vin ? `VIN: ${(v as { vin?: string }).vin}` : ''}{(v as { plate?: string }).plate ? ` · ${(v as { plate?: string }).plate}` : ''}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>

                <div className="login-field">
                  <label>Due Date</label>
                  <input type="date" value={form.dueDate} onChange={e => setForm(f => ({ ...f, dueDate: e.target.value }))} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)' }} />
                </div>
                <div className="login-field">
                  <label>Currency</label>
                  <select value={form.currency} onChange={e => setForm(f => ({ ...f, currency: e.target.value }))} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)' }}>
                    {CURRENCIES.filter(c => PORTAL_CURRENCIES.includes(c.code)).map(c => (
                      <option key={c.code} value={c.code}>{c.code} — {c.name} ({c.symbol})</option>
                    ))}
                  </select>
                </div>

                {/* Job Card autocomplete */}
                <div className="login-field" style={{ position: 'relative' }} ref={jcRef}>
                  <label>Job Card ID (optional)</label>
                  <input
                    value={jcQuery}
                    onChange={e => { setJcQuery(e.target.value); setForm(f => ({ ...f, jobCardId: e.target.value })); setJcOpen(true); }}
                    onFocus={() => setJcOpen(true)}
                    placeholder="Search JC number or customer…"
                    autoComplete="off"
                    style={{ border: `1px solid ${jcOpen ? 'var(--accent)' : 'var(--line)'}`, borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)', width: '100%', boxSizing: 'border-box' }}
                  />
                  {jcOpen && jcQuery.length > 0 && (() => {
                    const q = jcQuery.toLowerCase();
                    const matches = allJobCards.filter(jc =>
                      jc.id.toLowerCase().includes(q) ||
                      jc.customer.toLowerCase().includes(q) ||
                      (jc.vehicle ?? '').toLowerCase().includes(q)
                    ).slice(0, 8);
                    if (matches.length === 0) return null;
                    return (
                      <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 200, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: '0 6px 24px rgba(0,0,0,0.14)', maxHeight: 240, overflowY: 'auto', marginTop: 2 }}>
                        {matches.map(jc => (
                          <div key={jc.id}
                            onMouseDown={() => {
                              setForm(f => ({
                                ...f,
                                jobCardId: jc.id,
                                customerName: f.customerName || jc.customer,
                                customerId: f.customerId || '',
                                vehicle: f.vehicle || jc.vehicle || '',
                              }));
                              setJcQuery(jc.id);
                              if (!form.customerName) setCustQuery(jc.customer);
                              if (!form.vehicle) setVehQuery(jc.vehicle || '');
                              setJcOpen(false);
                            }}
                            style={{ padding: '9px 14px', cursor: 'pointer', fontSize: 13, borderBottom: '1px solid var(--line)' }}
                            onMouseEnter={e => (e.currentTarget.style.background = 'rgba(204,0,0,0.06)')}
                            onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                          >
                            <div style={{ fontWeight: 600 }}>{jc.id}</div>
                            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 1 }}>
                              {jc.customer}{jc.vehicle ? ` · ${jc.vehicle}` : ''} · <span style={{ color: '#888' }}>{jc.status}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* Line Items */}
              <div style={{ marginBottom: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <label className="section-label" style={{ marginBottom: 0 }}>Line Items</label>
                  <button type="button" className="mini-btn primary" onClick={addLine}>+ Add Line</button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '2fr 2fr 0.5fr 0.9fr 0.75fr 0.8fr 1fr auto', gap: 4, marginBottom: 4 }}>
                  {['Description (EN)', 'ລາຍລະອຽດ (ລາວ)', 'Qty', 'Cost', 'Markup %', '', ratesFetching ? 'Line Total ⟳' : 'Line Total', ''].map((h, idx) => (
                    <div key={idx} style={{ fontSize: 11, fontWeight: 600, color: idx === 6 && ratesFetching ? '#d97706' : 'var(--muted)', padding: '0 4px' }}>{h}</div>
                  ))}
                </div>
                {form.lines.map((line, i) => {
                  const rate = parseFloat(line.rate) || 0;
                  const qty = parseFloat(line.qty) || 0;
                  const lineCur = line.currency || form.currency;
                  const lineTotal = rate * qty;
                  return (
                    <div key={i} style={{ marginBottom: 6 }}>
                      <div style={{ display: 'grid', gridTemplateColumns: '2fr 2fr 0.5fr 0.9fr 0.75fr 0.8fr 1fr auto', gap: 4 }}>
                        <input value={line.description} onChange={e => setLine(i, 'description', e.target.value)} placeholder="Part / service description"
                          style={{ border: '1px solid var(--line)', borderRadius: 6, padding: '7px 8px', fontSize: 12, background: 'var(--surface)', color: 'var(--text)' }} />
                        <div style={{ display: 'flex', gap: 3 }}>
                          <input value={line.laoDescription} onChange={e => setLine(i, 'laoDescription', e.target.value)} placeholder="ລາຍລະອຽດ..."
                            style={{ flex: 1, border: '1px solid var(--line)', borderRadius: 6, padding: '7px 8px', fontSize: 12, background: 'var(--surface)', color: 'var(--text)', minWidth: 0 }} />
                          <button type="button" title={aiTranslation ? 'Translate English ⇄ Lao (AI)' : 'Auto-translate to Lao'}
                            onClick={async () => {
                              const patch = await translateLineTexts(line, aiTranslation);
                              if (!patch) return;
                              setForm(f => ({ ...f, lines: f.lines.map((l, idx) => idx !== i ? l : { ...l, ...patch }) }));
                            }}
                            style={{ padding: '4px 7px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--surface-soft)', cursor: 'pointer', fontSize: 13, whiteSpace: 'nowrap', color: 'var(--muted)' }}>🌐</button>
                        </div>
                        <input type="text" inputMode="numeric" value={line.qty} onChange={e => setLine(i, 'qty', e.target.value)} placeholder="1"
                          style={{ border: '1px solid var(--line)', borderRadius: 6, padding: '7px 6px', fontSize: 12, background: 'var(--surface)', color: 'var(--text)' }} />
                        <input type="text" inputMode="decimal" value={line.cost} onChange={e => setLine(i, 'cost', e.target.value)} placeholder="Cost"
                          style={{ border: '1px solid var(--line)', borderRadius: 6, padding: '7px 6px', fontSize: 12, background: 'var(--surface)', color: 'var(--text)' }} />
                        <input type="text" inputMode="decimal" value={line.markup} onChange={e => setLine(i, 'markup', e.target.value)} placeholder="0"
                          style={{ border: '1px solid var(--line)', borderRadius: 6, padding: '7px 6px', fontSize: 12, background: 'var(--surface)', color: 'var(--text)' }} />
                        <select value={line.currency} onChange={e => setLine(i, 'currency', e.target.value)}
                          style={{ border: '1px solid var(--line)', borderRadius: 6, padding: '7px 4px', fontSize: 11, background: 'var(--surface)', color: 'var(--text)' }}>
                          <option value="">— same —</option>
                          {[...CURRENCIES].sort((a, b) => {
                            const order = ['USD', 'THB', 'LAK'];
                            const ai = order.indexOf(a.code); const bi = order.indexOf(b.code);
                            if (ai !== -1 && bi !== -1) return ai - bi;
                            if (ai !== -1) return -1; if (bi !== -1) return 1;
                            return 0;
                          }).map(c => <option key={c.code} value={c.code}>{c.code}</option>)}
                        </select>
                        <div style={{ border: '1px solid var(--line)', borderRadius: 6, padding: '7px 6px', fontSize: 12, background: 'var(--surface-soft)', color: lineTotal < 0 ? '#22c55e' : lineCur !== form.currency ? '#d97706' : 'var(--text)', fontWeight: 600, display: 'flex', alignItems: 'center' }}>
                          {lineTotal !== 0 ? formatMoney(lineTotal, lineCur) : '—'}
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                          <button type="button" title="Move up" disabled={i === 0}
                            onClick={() => setForm(f => { const ls = [...f.lines]; [ls[i-1], ls[i]] = [ls[i], ls[i-1]]; return { ...f, lines: ls }; })}
                            style={{ background: 'none', border: '1px solid var(--line)', borderRadius: 4, color: i === 0 ? 'var(--line)' : 'var(--muted)', cursor: i === 0 ? 'default' : 'pointer', fontSize: 10, padding: '1px 5px', lineHeight: 1 }}>▲</button>
                          <button type="button" title="Move down" disabled={i === form.lines.length - 1}
                            onClick={() => setForm(f => { const ls = [...f.lines]; [ls[i], ls[i+1]] = [ls[i+1], ls[i]]; return { ...f, lines: ls }; })}
                            style={{ background: 'none', border: '1px solid var(--line)', borderRadius: 4, color: i === form.lines.length - 1 ? 'var(--line)' : 'var(--muted)', cursor: i === form.lines.length - 1 ? 'default' : 'pointer', fontSize: 10, padding: '1px 5px', lineHeight: 1 }}>▼</button>
                          <button type="button" title="Remove line" onClick={() => removeLine(i)}
                            style={{ background: 'none', border: 'none', color: 'var(--danger)', cursor: 'pointer', fontSize: 14, padding: '1px 3px', lineHeight: 1 }}>✕</button>
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 4, marginTop: 3, width: 'calc(100% - 32px)' }}>
                        <select aria-label="Line type" value={line.type ?? ''} onChange={e => setLine(i, 'type', e.target.value)}
                          style={{ border: '1px solid var(--line)', borderRadius: 4, padding: '3px 4px', fontSize: 10, background: 'var(--surface)', color: line.type ? 'var(--text)' : 'var(--muted)' }}>
                          <option value="">Type…</option>
                          {LINE_TYPE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                        <input value={line.note} onChange={e => setLine(i, 'note', e.target.value)} placeholder="Note / ref # (optional)"
                          style={{ flex: 1, minWidth: 0, border: '1px solid var(--line)', borderRadius: 4, padding: '3px 8px', fontSize: 10, background: 'var(--surface)', color: 'var(--muted)' }} />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Line items subtotal */}
              {(() => {
                const totalsMap: Record<string, number> = {};
                form.lines.forEach(l => {
                  const cur = l.currency || form.currency;
                  const val = (parseFloat(l.rate) || 0) * (parseFloat(l.qty) || 0);
                  totalsMap[cur] = (totalsMap[cur] || 0) + val;
                });
                const entries = Object.entries(totalsMap).filter(([, v]) => v !== 0);
                if (entries.length === 0) return null;
                return (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 16, padding: '10px 4px', borderTop: '2px solid var(--line)', marginBottom: 12 }}>
                    <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Line Items Total</span>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                      {entries.map(([cur, total]) => (
                        <span key={cur} style={{ fontSize: 15, fontWeight: 700, color: total < 0 ? '#22c55e' : cur !== form.currency ? '#d97706' : 'var(--text)' }}>
                          {formatMoney(total, cur)}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* A line priced but not quantified contributes nothing, so the
                  invoice totals correctly to less than it looks. Auto-drafted
                  invoices copy qty straight from the repair order, so a job
                  saved with 0 labour hours or a part with no quantity yields
                  a fully populated invoice for zero. Named here rather than
                  guessed at: inventing "1 hour" would be its own error, and
                  only the advisor knows the real figure. */}
              {(() => {
                const unpriced = form.lines.filter(l =>
                  (parseFloat(l.rate) || 0) > 0 && (parseFloat(l.qty) || 0) === 0,
                );
                if (unpriced.length === 0) return null;
                return (
                  <div style={{
                    marginBottom: 12, padding: '10px 12px', borderRadius: 8,
                    border: '1px solid var(--danger)', background: 'rgba(204,0,0,0.08)',
                    fontSize: 12, lineHeight: 1.5,
                  }}>
                    <strong>Quantity missing on {unpriced.length === 1 ? 'a line' : `${unpriced.length} lines`}.</strong>{' '}
                    {unpriced.map(l => l.description || 'Untitled line').join(', ')}
                    {unpriced.length === 1 ? ' has a price but a quantity of 0' : ' have a price but a quantity of 0'},
                    so {unpriced.length === 1 ? 'it adds' : 'they add'} nothing to the total.
                    Set the quantity, or remove the {unpriced.length === 1 ? 'line' : 'lines'}.
                  </div>
                );
              })()}

              {/* Adjustments */}
              {(() => {
                const { amount: adjEff, currency: adjCur } = calcFormEffectiveTotal(form.lines, form.currency);
                const discAmt = Math.min(Number(form.discount) || 0, adjEff);
                const taxPct  = Number(form.taxPct) || 0;
                const shopSup = Number(form.shopSupplies) || 0;
                const taxable = Math.max(adjEff - discAmt, 0) + shopSup;
                const taxAmt  = taxAmount(taxable, percentToTaxRate(taxPct));
                const liveTotal = taxable + taxAmt;
                return (
                  <>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
                      <div className="login-field">
                        <label>Discount ({adjCur})</label>
                        <DecimalInput
                          value={Number(form.discount) || 0}
                          onValueChange={n => setForm(f => ({ ...f, discount: n }))}
                          placeholder="0"
                          onFocus={e => e.target.select()}
                        />
                      </div>
                      {/* D1 Imports charges no tax; shown only to clear it from an older invoice. */}
                      {(!isTaxFreeShop(getShopId()) || taxPct > 0) && <div className="login-field">
                        <label>Tax / VAT (%)</label>
                        <DecimalInput
                          value={Number(form.taxPct) || 0}
                          max={100}
                          onValueChange={n => setForm(f => ({ ...f, taxPct: n }))}
                          placeholder="0"
                          onFocus={e => e.target.select()}
                        />
                        {taxPct > 0 && <div style={{ fontSize: 11, color: '#f59e0b', marginTop: 3 }}>= +{formatMoney(taxAmt, adjCur)}</div>}
                      </div>}
                    </div>
                    {adjEff > 0 && (
                      <div style={{ background: 'var(--surface-soft)', border: '1px solid var(--line)', borderRadius: 10, padding: '12px 16px', marginBottom: 12, fontSize: 13 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--muted)', marginBottom: 4 }}>
                          <span>Subtotal</span><span>{formatMoney(adjEff, adjCur)}</span>
                        </div>
                        {discAmt > 0 && (
                          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#4caf50', marginBottom: 4 }}>
                            <span>Discount</span><span>-{formatMoney(discAmt, adjCur)}</span>
                          </div>
                        )}
                        {shopSup > 0 && (
                          <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--muted)', marginBottom: 4 }}>
                            <span>Shop Supplies</span><span>+{formatMoney(shopSup, adjCur)}</span>
                          </div>
                        )}
                        {taxAmt > 0 && (
                          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#f59e0b', marginBottom: 4 }}>
                            <span>Tax / VAT ({taxPct}%)</span><span>+{formatMoney(taxAmt, adjCur)}</span>
                          </div>
                        )}
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: 15, borderTop: '2px solid var(--line)', paddingTop: 8, marginTop: 4, color: 'var(--accent)' }}>
                          <span>TOTAL</span><span>{formatMoney(liveTotal, adjCur)}</span>
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}

              <div className="login-field" style={{ marginBottom: 12 }}>
                <label>Notes</label>
                <textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} rows={2} placeholder="Payment terms, warranty info…" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, width: '100%', resize: 'vertical' }} />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => { setShowForm(false); setEditingId(null); }}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving…' : editingId ? 'Save Changes' : 'Create Invoice'}
                </button>
              </div>
            </form>
          )}

          {loading && <p style={{ color: 'var(--muted)' }}>Loading invoices…</p>}
          {!loading && filtered.length === 0 && (
            <p style={{ color: 'var(--muted)', textAlign: 'center', padding: 20 }}>
              {invoices.length === 0 ? 'No invoices yet. Create your first one.' : 'No invoices match your filter.'}
            </p>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {invPage.pageItems.map((inv, idx) => {
              const t = calculateTotals(inv);
              const eff = getEffectiveTotal(inv);
              const isSelected = selected?.id === inv.id;
              const isLatest = inv.id === invoices[0]?.id;
              return (
                <div
                  key={inv.id}
                  onClick={() => { setSelected(inv); setShowForm(false); }}
                  style={{
                    padding: '12px 14px', borderRadius: 10, cursor: 'pointer',
                    border: `1px solid ${isSelected ? 'var(--accent)' : 'var(--line)'}`,
                    background: isSelected ? 'rgba(204,0,0,0.06)' : 'var(--surface-soft)',
                    transition: 'all 0.15s',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <strong style={{ fontSize: 14 }}>{inv.invoiceNumber}</strong>
                      <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 700, color: STATUS_COLORS[inv.status] || '#888', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                        {inv.status}{inv.status === 'Paid' && invoicePaymentLabel(inv.invoiceNumber, allPayments) ? ` · ${invoicePaymentLabel(inv.invoiceNumber, allPayments)}` : ''}
                      </span>
                      <CreatedByApiBadge createdVia={inv.createdVia} />
                      {isLatest && <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 700, color: 'var(--accent)', background: 'rgba(204,0,0,0.1)', padding: '1px 6px', borderRadius: 10 }}>LATEST</span>}
                      <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 2 }}>{inv.customerName}</div>
                      <div style={{ fontSize: 12, color: 'var(--muted)' }}>{inv.vehicle}</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>{formatMoney(eff.amount, eff.currency)}</div>
                      <div style={{ fontSize: 11, color: 'var(--muted)' }}>{fmt(inv.createdAt)}</div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <Pagination
            page={invPage.page} totalPages={invPage.totalPages} totalItems={invPage.totalItems}
            startIndex={invPage.startIndex} endIndex={invPage.endIndex}
            hasPrev={invPage.hasPrev} hasNext={invPage.hasNext}
            onPrev={invPage.prevPage} onNext={invPage.nextPage}
            onFirst={invPage.goToFirst} onLast={invPage.goToLast} onPage={invPage.setPage}
          />
        </Panel>

        {/* ── Right: Invoice Detail ── */}
        {false && (
          <div>
            <form onSubmit={handleSave}>
              <h3 style={{ margin: '0 0 16px', fontSize: 16 }}>{editingId ? `✏️ Edit ${form.invoiceNumber}` : 'New Invoice'}</h3>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
                <div className="login-field">
                  <label>Invoice #</label>
                  <input value={form.invoiceNumber} onChange={e => setForm(f => ({ ...f, invoiceNumber: e.target.value }))} required readOnly={!!editingId} style={editingId ? { opacity: 0.6, background: 'var(--surface-soft)' } : {}} />
                </div>
                <div className="login-field">
                  <label>Status</label>
                  <select value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)' }}>
                    {['Draft', 'Sent', 'Paid', 'Void'].map(s => <option key={s}>{s}</option>)}
                  </select>
                </div>
                <div className="login-field" style={{ gridColumn: '1 / -1', position: 'relative' }} ref={custRef}>
                  <label>Customer</label>
                  <input
                    value={custQuery}
                    onChange={e => { setCustQuery(e.target.value); setCustOpen(true); }}
                    onFocus={() => setCustOpen(true)}
                    placeholder="Search customers…"
                    style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)', width: '100%', boxSizing: 'border-box' }}
                    autoComplete="off"
                  />
                  {custOpen && (
                    <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 999, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: '0 4px 16px rgba(0,0,0,0.15)', maxHeight: 220, overflowY: 'auto', marginTop: 2 }}>
                      {customers.filter(c => !custQuery || c.name.toLowerCase().includes(custQuery.toLowerCase())).slice(0, 20).map(c => (
                        <div key={c.id} onMouseDown={async () => {
                          setForm(f => ({ ...f, customerId: c.id, customerName: c.name, vehicle: '' }));
                          setCustQuery(c.name);
                          setCustOpen(false);
                          setVehQuery('');
                          setCustVehicles([]);
                          const shopId = getShopId();
                          const { data } = await supabase.from('vehicles').select('id, label').eq('shop_id', shopId).eq('customer_id', c.id).order('label').limit(500);
                          setCustVehicles(data ?? []);
                        }} style={{ padding: '10px 14px', cursor: 'pointer', fontSize: 13, borderBottom: '1px solid var(--line)' }}
                          onMouseEnter={e => (e.currentTarget.style.background = 'var(--surface-soft)')}
                          onMouseLeave={e => (e.currentTarget.style.background = '')}>
                          {c.name}
                        </div>
                      ))}
                      {custQuery && !customers.some(c => c.name.toLowerCase() === custQuery.toLowerCase()) && (
                        <div onMouseDown={() => addNewCustomer(custQuery)}
                          style={{ padding: '10px 14px', cursor: 'pointer', fontSize: 13, color: 'var(--accent)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, opacity: addingCustomer ? 0.5 : 1 }}>
                          {addingCustomer ? '⏳ Adding…' : `+ Add "${custQuery}" as new customer`}
                        </div>
                      )}
                      {!custQuery && customers.length === 0 && (
                        <div style={{ padding: '10px 14px', color: 'var(--muted)', fontSize: 13 }}>No customers found</div>
                      )}
                    </div>
                  )}
                </div>
                <div className="login-field" style={{ position: 'relative' }} ref={vehRef}>
                  <label>Vehicle</label>
                  <input
                    value={vehQuery}
                    onChange={e => { setVehQuery(e.target.value); setVehOpen(true); setForm(f => ({ ...f, vehicle: e.target.value })); }}
                    onFocus={() => setVehOpen(true)}
                    placeholder="Search by year/make/model, VIN, plate…"
                    style={{ border: `1px solid ${!form.vehicle ? 'var(--accent)' : 'var(--line)'}`, borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)', width: '100%', boxSizing: 'border-box' }}
                    autoComplete="off"
                  />
                  {vehOpen && (
                    <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 999, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: '0 4px 16px rgba(0,0,0,0.15)', maxHeight: 200, overflowY: 'auto', marginTop: 2 }}>
                      {(form.customerId ? custVehicles.map(v => ({ ...v, customerId: form.customerId })) : allVehicles)
                        .filter(v => !vehQuery || [v.label, (v as { vin?: string }).vin, (v as { plate?: string }).plate].filter(Boolean).some(s => s!.toLowerCase().includes(vehQuery.toLowerCase())))
                        .slice(0, 20).map(v => (
                          <div key={v.id} onMouseDown={() => {
                            setForm(f => ({ ...f, vehicle: v.label }));
                            setVehQuery(v.label);
                            setVehOpen(false);
                          }} style={{ padding: '10px 14px', cursor: 'pointer', fontSize: 13, borderBottom: '1px solid var(--line)' }}
                            onMouseEnter={e => (e.currentTarget.style.background = 'var(--surface-soft)')}
                            onMouseLeave={e => (e.currentTarget.style.background = '')}>
                            {v.label}
                          </div>
                        ))}
                      {vehQuery && (
                        <div style={{ padding: '10px 14px', color: 'var(--muted)', fontSize: 12, borderTop: '1px solid var(--line)' }}>
                          Press Enter to use "{vehQuery}" as-is
                        </div>
                      )}
                    </div>
                  )}
                </div>
                <div className="login-field">
                  <label>Due Date</label>
                  <input type="date" value={form.dueDate} onChange={e => setForm(f => ({ ...f, dueDate: e.target.value }))} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)' }} />
                </div>
                <div className="login-field" style={{ position: 'relative' }} ref={jcRef}>
                  <label>Job Card ID (optional)</label>
                  <input
                    value={jcQuery}
                    onChange={e => { setJcQuery(e.target.value); setJcOpen(true); setForm(f => ({ ...f, jobCardId: e.target.value })); }}
                    onFocus={() => setJcOpen(true)}
                    placeholder="JC-001"
                    style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)', width: '100%', boxSizing: 'border-box' }}
                    autoComplete="off"
                  />
                  {jcOpen && allJobCards.length > 0 && (
                    <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 999, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: '0 4px 16px rgba(0,0,0,0.15)', maxHeight: 200, overflowY: 'auto', marginTop: 2 }}>
                      {allJobCards.filter(jc => !jcQuery || (jc.ro ?? '').toLowerCase().includes(jcQuery.toLowerCase()) || jc.customer?.toLowerCase().includes(jcQuery.toLowerCase())).slice(0, 20).map(jc => (
                        <div key={jc.id} onMouseDown={() => {
                          setForm(f => ({ ...f, jobCardId: jc.ro ?? '' }));
                          setJcQuery(jc.ro ?? '');
                          setJcOpen(false);
                        }} style={{ padding: '10px 14px', cursor: 'pointer', fontSize: 13, borderBottom: '1px solid var(--line)' }}
                          onMouseEnter={e => (e.currentTarget.style.background = 'var(--surface-soft)')}
                          onMouseLeave={e => (e.currentTarget.style.background = '')}>
                          <span style={{ fontWeight: 600 }}>{jc.ro}</span>
                          {jc.customer && <span style={{ color: 'var(--muted)', marginLeft: 8 }}>{jc.customer}</span>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="login-field">
                  <label>Currency</label>
                  <select value={form.currency} onChange={e => setForm(f => ({ ...f, currency: e.target.value }))} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)' }}>
                    {CURRENCIES.filter(c => PORTAL_CURRENCIES.includes(c.code)).map(c => (
                      <option key={c.code} value={c.code}>{c.code} — {c.name} ({c.symbol})</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Line Items */}
              <div style={{ marginBottom: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <label className="section-label" style={{ marginBottom: 0 }}>Line Items</label>
                  <button type="button" className="mini-btn primary" onClick={addLine}>+ Add Line</button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '2fr 2fr 0.5fr 0.9fr 0.75fr 0.8fr 1fr auto', gap: 4, marginBottom: 4 }}>
                  {['Description (EN)', 'ລາຍລະອຽດ (ລາວ)', 'Qty', 'Cost', 'Markup %', '', ratesFetching ? 'Line Total ⟳' : 'Line Total', ''].map((h, idx) => (
                    <div key={idx} style={{ fontSize: 11, fontWeight: 600, color: idx === 6 && ratesFetching ? '#d97706' : 'var(--muted)', padding: '0 4px' }}>{h}</div>
                  ))}
                </div>
                {form.lines.map((line, i) => {
                  const rate = parseFloat(line.rate) || 0;
                  const qty = parseFloat(line.qty) || 0;
                  const lineCur = line.currency || form.currency;
                  const lineTotal = rate * qty;
                  return (
                    <div key={i} style={{ marginBottom: 6 }}>
                      <div style={{ display: 'grid', gridTemplateColumns: '2fr 2fr 0.5fr 0.9fr 0.75fr 0.8fr 1fr auto', gap: 4 }}>
                        <input value={line.description} onChange={e => setLine(i, 'description', e.target.value)} placeholder="Part / service description"
                          style={{ border: '1px solid var(--line)', borderRadius: 6, padding: '7px 8px', fontSize: 12, background: 'var(--surface)', color: 'var(--text)' }} />
                        <div style={{ display: 'flex', gap: 3 }}>
                          <input value={line.laoDescription} onChange={e => setLine(i, 'laoDescription', e.target.value)} placeholder="ລາຍລະອຽດ..."
                            style={{ flex: 1, border: '1px solid var(--line)', borderRadius: 6, padding: '7px 8px', fontSize: 12, background: 'var(--surface)', color: 'var(--text)', minWidth: 0 }} />
                          <button type="button" title={aiTranslation ? 'Translate English ⇄ Lao (AI)' : 'Auto-translate to Lao'}
                            onClick={async () => {
                              const patch = await translateLineTexts(line, aiTranslation);
                              if (!patch) return;
                              setForm(f => ({ ...f, lines: f.lines.map((l, idx) => idx !== i ? l : { ...l, ...patch }) }));
                            }}
                            style={{ padding: '4px 7px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--surface-soft)', cursor: 'pointer', fontSize: 13, whiteSpace: 'nowrap', color: 'var(--muted)' }}>🌐</button>
                        </div>
                        <input type="text" inputMode="numeric" value={line.qty} onChange={e => setLine(i, 'qty', e.target.value)} placeholder="1"
                          style={{ border: '1px solid var(--line)', borderRadius: 6, padding: '7px 6px', fontSize: 12, background: 'var(--surface)', color: 'var(--text)' }} />
                        <input type="text" inputMode="decimal" value={line.cost} onChange={e => setLine(i, 'cost', e.target.value)} placeholder="Cost"
                          style={{ border: '1px solid var(--line)', borderRadius: 6, padding: '7px 6px', fontSize: 12, background: 'var(--surface)', color: 'var(--text)' }} />
                        <input type="text" inputMode="decimal" value={line.markup} onChange={e => setLine(i, 'markup', e.target.value)} placeholder="0"
                          style={{ border: '1px solid var(--line)', borderRadius: 6, padding: '7px 6px', fontSize: 12, background: 'var(--surface)', color: 'var(--text)' }} />
                        <select value={line.currency} onChange={e => setLine(i, 'currency', e.target.value)}
                          style={{ border: '1px solid var(--line)', borderRadius: 6, padding: '7px 4px', fontSize: 11, background: 'var(--surface)', color: 'var(--text)' }}>
                          <option value="">— same —</option>
                          {[...CURRENCIES].sort((a, b) => {
                            const order = ['USD', 'THB', 'LAK'];
                            const ai = order.indexOf(a.code); const bi = order.indexOf(b.code);
                            if (ai !== -1 && bi !== -1) return ai - bi;
                            if (ai !== -1) return -1; if (bi !== -1) return 1;
                            return 0;
                          }).map(c => <option key={c.code} value={c.code}>{c.code}</option>)}
                        </select>
                        <div style={{ border: '1px solid var(--line)', borderRadius: 6, padding: '7px 6px', fontSize: 12, background: 'var(--surface-soft)', color: lineTotal < 0 ? '#22c55e' : lineCur !== form.currency ? '#d97706' : 'var(--text)', fontWeight: 600, display: 'flex', alignItems: 'center' }}>
                          {lineTotal !== 0 ? formatMoney(lineTotal, lineCur) : '—'}
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                          <button type="button" title="Move up" disabled={i === 0}
                            onClick={() => setForm(f => { const ls = [...f.lines]; [ls[i-1], ls[i]] = [ls[i], ls[i-1]]; return { ...f, lines: ls }; })}
                            style={{ background: 'none', border: '1px solid var(--line)', borderRadius: 4, color: i === 0 ? 'var(--line)' : 'var(--muted)', cursor: i === 0 ? 'default' : 'pointer', fontSize: 10, padding: '1px 5px', lineHeight: 1 }}>▲</button>
                          <button type="button" title="Move down" disabled={i === form.lines.length - 1}
                            onClick={() => setForm(f => { const ls = [...f.lines]; [ls[i], ls[i+1]] = [ls[i+1], ls[i]]; return { ...f, lines: ls }; })}
                            style={{ background: 'none', border: '1px solid var(--line)', borderRadius: 4, color: i === form.lines.length - 1 ? 'var(--line)' : 'var(--muted)', cursor: i === form.lines.length - 1 ? 'default' : 'pointer', fontSize: 10, padding: '1px 5px', lineHeight: 1 }}>▼</button>
                          <button type="button" title="Remove line" onClick={() => removeLine(i)}
                            style={{ background: 'none', border: 'none', color: 'var(--danger)', cursor: 'pointer', fontSize: 14, padding: '1px 3px', lineHeight: 1 }}>✕</button>
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 4, marginTop: 3, width: 'calc(100% - 32px)' }}>
                        <select aria-label="Line type" value={line.type ?? ''} onChange={e => setLine(i, 'type', e.target.value)}
                          style={{ border: '1px solid var(--line)', borderRadius: 4, padding: '3px 4px', fontSize: 10, background: 'var(--surface)', color: line.type ? 'var(--text)' : 'var(--muted)' }}>
                          <option value="">Type…</option>
                          {LINE_TYPE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                        <input value={line.note} onChange={e => setLine(i, 'note', e.target.value)} placeholder="Note / ref # (optional)"
                          style={{ flex: 1, minWidth: 0, border: '1px solid var(--line)', borderRadius: 4, padding: '3px 8px', fontSize: 10, background: 'var(--surface)', color: 'var(--muted)' }} />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Line items subtotal */}
              {(() => {
                const totalsMap: Record<string, number> = {};
                form.lines.forEach(l => {
                  const cur = l.currency || form.currency;
                  const val = (parseFloat(l.rate) || 0) * (parseFloat(l.qty) || 0);
                  totalsMap[cur] = (totalsMap[cur] || 0) + val;
                });
                const entries = Object.entries(totalsMap).filter(([, v]) => v !== 0);
                if (entries.length === 0) return null;
                return (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 16, padding: '10px 4px', borderTop: '2px solid var(--line)', marginBottom: 12 }}>
                    <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Line Items Total</span>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                      {entries.map(([cur, total]) => (
                        <span key={cur} style={{ fontSize: 15, fontWeight: 700, color: total < 0 ? '#22c55e' : cur !== form.currency ? '#d97706' : 'var(--text)' }}>
                          {formatMoney(total, cur)}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* A line priced but not quantified contributes nothing, so the
                  invoice totals correctly to less than it looks. Auto-drafted
                  invoices copy qty straight from the repair order, so a job
                  saved with 0 labour hours or a part with no quantity yields
                  a fully populated invoice for zero. Named here rather than
                  guessed at: inventing "1 hour" would be its own error, and
                  only the advisor knows the real figure. */}
              {(() => {
                const unpriced = form.lines.filter(l =>
                  (parseFloat(l.rate) || 0) > 0 && (parseFloat(l.qty) || 0) === 0,
                );
                if (unpriced.length === 0) return null;
                return (
                  <div style={{
                    marginBottom: 12, padding: '10px 12px', borderRadius: 8,
                    border: '1px solid var(--danger)', background: 'rgba(204,0,0,0.08)',
                    fontSize: 12, lineHeight: 1.5,
                  }}>
                    <strong>Quantity missing on {unpriced.length === 1 ? 'a line' : `${unpriced.length} lines`}.</strong>{' '}
                    {unpriced.map(l => l.description || 'Untitled line').join(', ')}
                    {unpriced.length === 1 ? ' has a price but a quantity of 0' : ' have a price but a quantity of 0'},
                    so {unpriced.length === 1 ? 'it adds' : 'they add'} nothing to the total.
                    Set the quantity, or remove the {unpriced.length === 1 ? 'line' : 'lines'}.
                  </div>
                );
              })()}

              {/* Adjustments */}
              {(() => {
                const { amount: adjEff, currency: adjCur } = calcFormEffectiveTotal(form.lines, form.currency);
                const discAmt = Math.min(Number(form.discount) || 0, adjEff);
                const taxPct  = Number(form.taxPct) || 0;
                const shopSup = Number(form.shopSupplies) || 0;
                const taxable = Math.max(adjEff - discAmt, 0) + shopSup;
                const taxAmt  = taxAmount(taxable, percentToTaxRate(taxPct));
                const liveTotal = taxable + taxAmt;
                return (
                  <>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
                      <div className="login-field">
                        <label>Discount ({adjCur})</label>
                        <DecimalInput
                          value={Number(form.discount) || 0}
                          onValueChange={n => setForm(f => ({ ...f, discount: n }))}
                          placeholder="0"
                          onFocus={e => e.target.select()}
                        />
                      </div>
                      {/* D1 Imports charges no tax; shown only to clear it from an older invoice. */}
                      {(!isTaxFreeShop(getShopId()) || taxPct > 0) && <div className="login-field">
                        <label>Tax / VAT (%)</label>
                        <DecimalInput
                          value={Number(form.taxPct) || 0}
                          max={100}
                          onValueChange={n => setForm(f => ({ ...f, taxPct: n }))}
                          placeholder="0"
                          onFocus={e => e.target.select()}
                        />
                        {taxPct > 0 && <div style={{ fontSize: 11, color: '#f59e0b', marginTop: 3 }}>= +{formatMoney(taxAmt, adjCur)}</div>}
                      </div>}
                    </div>
                    {/* Live running total — updates instantly as form changes */}
                    {adjEff > 0 && (
                      <div style={{ background: 'var(--surface-soft)', border: '1px solid var(--line)', borderRadius: 10, padding: '12px 16px', marginBottom: 12, fontSize: 13 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--muted)', marginBottom: 4 }}>
                          <span>Subtotal</span><span>{formatMoney(adjEff, adjCur)}</span>
                        </div>
                        {discAmt > 0 && (
                          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#4caf50', marginBottom: 4 }}>
                            <span>Discount</span><span>-{formatMoney(discAmt, adjCur)}</span>
                          </div>
                        )}
                        {shopSup > 0 && (
                          <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--muted)', marginBottom: 4 }}>
                            <span>Shop Supplies</span><span>+{formatMoney(shopSup, adjCur)}</span>
                          </div>
                        )}
                        {taxAmt > 0 && (
                          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#f59e0b', marginBottom: 4 }}>
                            <span>Tax / VAT ({taxPct}%)</span><span>+{formatMoney(taxAmt, adjCur)}</span>
                          </div>
                        )}
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: 15, borderTop: '2px solid var(--line)', paddingTop: 8, marginTop: 4, color: 'var(--accent)' }}>
                          <span>TOTAL</span><span>{formatMoney(liveTotal, adjCur)}</span>
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}

              <div className="login-field" style={{ marginBottom: 12 }}>
                <label>Notes</label>
                <textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} rows={2} placeholder="Payment terms, warranty info…" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, width: '100%', resize: 'vertical' }} />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => { setShowForm(false); setEditingId(null); }}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving…' : editingId ? 'Save Changes' : 'Create Invoice'}
                </button>
              </div>
            </form>
          </div>
        )}
        {selected && totals && (
          <div>
            {/* Action bar */}
            <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
              <select
                value={selected.status}
                onChange={e => handleStatusChange(selected, e.target.value)}
                style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-soft)', color: 'var(--text)', fontWeight: 600 }}
              >
                {['Draft', 'Sent', 'Paid', 'Void'].map(s => <option key={s}>{s}</option>)}
              </select>
              <button className="btn btn-primary" onClick={() => openEditForm(selected)}>✏️ Edit</button>
              <button
                onClick={() => handleCloneInvoice(selected)}
                onMouseEnter={e => { e.currentTarget.style.background = 'linear-gradient(135deg, #ff6b00, #ff9500)'; e.currentTarget.style.color = '#fff'; }}
                onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#ff6b00'; }}
                style={{
                  padding: '8px 16px', borderRadius: 999, border: '2px solid #ff6b00', cursor: 'pointer',
                  fontWeight: 700, fontSize: 13, letterSpacing: 0.3,
                  background: 'transparent',
                  color: '#ff6b00', boxShadow: '0 2px 8px rgba(255,107,0,0.45)',
                  animation: 'clonePulse 2s ease-in-out infinite',
                  transition: 'background 0.15s, color 0.15s',
                }}>
                ⚡ Clone
              </button>
              <button className="btn" onClick={() => printInvoice(selected, totals, invoicePayments)}>👁 Preview / Print</button>
              {selected.status !== 'Paid' && (
                <button className="btn" style={{ background: 'rgba(76,175,80,0.12)', color: '#4caf50', border: '1px solid #4caf5044' }} onClick={() => handleMarkPaid(selected)}>✓ Mark Paid</button>
              )}
              {selected.status !== 'Paid' && (
                <button className="btn" style={{ background: 'rgba(33,150,243,0.1)', color: '#2196f3', border: '1px solid #2196f344', fontWeight: 600 }}
                  onClick={() => {
                    dispatch({ type: 'SET_PREFILL', prefill: { customerName: selected.customerName, customerId: selected.customerId } });
                    dispatch({ type: 'SET_MODULE', module: 'payments' });
                  }}>💳 Record Payment →</button>
              )}
              <button className="btn" onClick={() => printInvoice(selected, totals, invoicePayments)}>🖨 Print / PDF</button>
              <button className="btn" style={{ background: 'rgba(33,150,243,0.1)', color: '#2196f3', border: '1px solid #2196f344' }} onClick={() => openEmailModal(selected)}>✉️ Email Customer</button>
              <SendWhatsAppButton resourceType="invoice" resourceId={selected.id} title={`${selected.invoiceNumber} · ${selected.customerName}`} />
              {selected.status !== 'Void' && (
                <button className="btn" style={{ background: 'rgba(97,97,97,0.1)', color: '#616161', border: '1px solid #61616144' }} onClick={() => handleVoid(selected)}>🚫 Void</button>
              )}
              <button className="btn" style={{ color: 'var(--danger)', marginLeft: 'auto' }} onClick={() => handleDelete(selected)}>Delete</button>
            </div>

            {/* Print-ready invoice */}
            <div ref={printRef} style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 14, padding: 28 }} className="invoice-print">
              {/* Header */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24, paddingBottom: 20, borderBottom: '2px solid var(--accent)' }}>
                <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
                  {shopSettings?.logoUrl && (
                    <StorageImage url={shopSettings.logoUrl} alt="Logo" style={{ height: 64, maxWidth: 180, objectFit: 'contain', borderRadius: 6 }} />
                  )}
                  <div>
                    <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--accent)', letterSpacing: '-0.5px' }}>{shopSettings?.companyName || 'RedlineD1'}</div>
                    {shopSettings?.tagline && <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 1 }}>{shopSettings.tagline}</div>}
                    {shopSettings?.address && <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4, whiteSpace: 'pre-line' }}>{shopSettings.address}</div>}
                    {shopSettings?.phone && <div style={{ fontSize: 12, color: 'var(--muted)' }}>📞 {shopSettings.phone}</div>}
                    {shopSettings?.email && <div style={{ fontSize: 12, color: 'var(--muted)' }}>✉️ {shopSettings.email}</div>}
                    {shopSettings?.website && <div style={{ fontSize: 12, color: 'var(--muted)' }}>🌐 {shopSettings.website}</div>}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 22, fontWeight: 700 }}>{selected.invoiceNumber}</div>
                  <div style={{ marginTop: 4 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, padding: '3px 10px', borderRadius: 20, background: STATUS_COLORS[selected.status] + '22', color: STATUS_COLORS[selected.status] }}>
                      {selected.status.toUpperCase()}{selected.status === 'Paid' && invoicePaymentLabel(selected.invoiceNumber, invoicePayments) ? ` · ${invoicePaymentLabel(selected.invoiceNumber, invoicePayments).toUpperCase()}` : ''}
                    </span>
                    <CreatedByApiBadge createdVia={selected.createdVia} />
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 6 }}>
                    Date: {fmt(selected.createdAt)}<br />
                    {selected.dueDate && <>Due: {fmt(selected.dueDate)}<br /></>}
                    {selected.paidDate && <span style={{ color: '#4caf50' }}>Paid: {fmt(selected.paidDate)}</span>}
                  </div>
                </div>
              </div>

              {/* Bill To */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, marginBottom: 20 }}>
                <div>
                  <div className="section-label" style={{ marginBottom: 6 }}>
                    Bill To
                  </div>
                  <div style={{ fontWeight: 600 }}>{selected.customerName}</div>
                  {selected.vehicle && <div style={{ fontSize: 13, color: 'var(--muted)' }}>{selected.vehicle}</div>}
                </div>
                {selected.jobCardId && (
                  <div>
                    <div className="section-label" style={{ marginBottom: 6 }}>
                      Reference
                    </div>
                    <div style={{ fontSize: 13 }}>Job Card: <strong>{selected.jobCardId}</strong></div>
                  </div>
                )}
              </div>

              {/* Line items table */}
              <table style={{ marginBottom: 0 }}>
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left', width: 110 }}>Note / Ref</th>
                    <th style={{ textAlign: 'left' }}>Description</th>
                    <th style={{ textAlign: 'right', width: 70 }}>Qty</th>
                    <th style={{ textAlign: 'right', width: 100 }}>Rate</th>
                    <th style={{ textAlign: 'right', width: 110 }}>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {selected.lines.length === 0 && (
                    <tr><td colSpan={5} style={{ color: 'var(--muted)', textAlign: 'center', padding: '16px 0' }}>No line items</td></tr>
                  )}
                  {selected.lines.map((line, i) => {
                    const lc = line.currency || selected.currency;
                    return (
                    <tr key={i} style={{ background: i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'transparent' }}>
                      <td style={{ color: 'var(--muted)', fontSize: 12 }}>{line.note || '—'}</td>
                      <td>
                        <div>{line.description}</div>
                        {line.laoDescription && <div style={{ fontSize: 12, color: 'var(--muted)' }}>{line.laoDescription}</div>}
                      </td>
                      <td style={{ textAlign: 'right' }}>{line.qty}</td>
                      <td style={{ textAlign: 'right' }}>{formatMoney(line.rate, lc)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 600, color: lc !== selected.currency ? '#d97706' : undefined }}>{formatMoney(line.qty * line.rate, lc)}</td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>

              {/* Totals */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
                <div style={{ width: 280 }}>
                  {/* Per-currency subtotals for any foreign-currency lines */}
                  {Object.entries(totals.byCurrency).filter(([cur]) => cur !== selected.currency).map(([cur, amt]) => (
                    <div key={cur} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px solid var(--line)', fontSize: 13 }}>
                      <span style={{ color: '#d97706' }}>Subtotal ({cur})</span>
                      <span style={{ color: '#d97706', fontWeight: 600 }}>{formatMoney(amt, cur)}</span>
                    </div>
                  ))}
                  {totals.subtotal > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px solid var(--line)', fontSize: 13 }}>
                      <span style={{ color: 'var(--muted)' }}>Subtotal ({selected.currency})</span>
                      <span>{formatMoney(totals.subtotal, selected.currency)}</span>
                    </div>
                  )}
                  {totals.discount > 0 && (() => {
                    const foreignCurs = Object.keys(totals.byCurrency).filter(c => c !== selected.currency);
                    const allForeign = totals.subtotal === 0 && foreignCurs.length === 1;
                    const discCur = allForeign ? foreignCurs[0] : selected.currency;
                    return (
                      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px solid var(--line)', fontSize: 13 }}>
                        <span style={{ color: 'var(--muted)' }}>Discount</span>
                        <span>-{formatMoney(totals.discount, discCur)}</span>
                      </div>
                    );
                  })()}
                  {totals.shopSupplies > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px solid var(--line)', fontSize: 13 }}>
                      <span style={{ color: 'var(--muted)' }}>Shop Supplies</span>
                      <span>{formatMoney(totals.shopSupplies, selected.currency)}</span>
                    </div>
                  )}
                  {totals.tax > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px solid var(--line)', fontSize: 13 }}>
                      <span style={{ color: 'var(--muted)' }}>Tax / VAT ({formatTaxPercent(selected.taxRate)}%)</span>
                      <span>+{formatMoney(totals.tax, selected.currency)}</span>
                    </div>
                  )}
                  {/* Show total per currency when all lines share one non-base currency */}
                  {(() => {
                    const foreignCurs = Object.keys(totals.byCurrency).filter(c => c !== selected.currency);
                    const allForeign = totals.subtotal === 0 && foreignCurs.length === 1;
                    const displayCur = allForeign ? foreignCurs[0] : selected.currency;
                    const foreignGross = allForeign ? totals.byCurrency[foreignCurs[0]] : 0;
                    const afterDisc = allForeign ? Math.max(foreignGross - totals.discount, 0) : 0;
                    const taxable = allForeign ? afterDisc + totals.shopSupplies : 0;
                    const displayTax = allForeign ? Math.round(taxable * selected.taxRate) : totals.tax;
                    const displayAmt = allForeign ? taxable + displayTax : totals.total;
                    const taxPct = formatTaxPercent(selected.taxRate);
                    return (
                      <>
                        {(allForeign ? displayTax : totals.tax) > 0 && (
                          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px solid var(--line)', fontSize: 13 }}>
                            <span style={{ color: 'var(--muted)' }}>Tax / VAT ({taxPct}%)</span>
                            <span>+{formatMoney(allForeign ? displayTax : totals.tax, displayCur)}</span>
                          </div>
                        )}
                        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0 4px', fontWeight: 800, fontSize: 17, borderTop: '2px solid var(--accent)', marginTop: 4 }}>
                          <span>Total ({displayCur})</span>
                          <span style={{ color: 'var(--accent)' }}>{formatMoney(displayAmt, displayCur)}</span>
                        </div>
                      </>
                    );
                  })()}
                  {/* Total in LAK — D1 shops only, every currency on the invoice */}
                  {(() => {
                    const lakGroups = invoiceLakGroups(selected);
                    return isD1Shop && needsLakTotal(lakGroups) && (
                      <LakTotalBox groups={lakGroups} rateFor={lakRateFor} dailyRateFor={lakDailyRateFor} onRateChange={updateLakRate} />
                    );
                  })()}
                  {invoicePayments.length > 0 && (() => {
                    // Mirror the effective-total logic (same as Total row above, including tax)
                    const foreignCurs = Object.keys(totals.byCurrency).filter(c => c !== selected.currency);
                    const allForeign = totals.subtotal === 0 && foreignCurs.length === 1;
                    const effectiveCur = allForeign ? foreignCurs[0] : selected.currency;
                    const effectiveTotal = allForeign
                      ? (() => {
                          const afterDisc = Math.max(totals.byCurrency[foreignCurs[0]] - totals.discount, 0);
                          const taxable = afterDisc + totals.shopSupplies;
                          return taxable + Math.round(taxable * selected.taxRate);
                        })()
                      : totals.total;
                    const receivedInEffective = invoicePayments.filter(p => p.currency === effectiveCur).reduce((s, p) => s + p.amount, 0);
                    const balance = effectiveTotal - receivedInEffective;
                    return (
                      <>
                        {invoicePayments.map(p => (
                          <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0', fontSize: 13, borderBottom: '1px solid var(--line)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span style={{ color: '#4caf50', fontWeight: 600 }}>
                                {p.method}{p.currency !== effectiveCur ? ` (${p.currency})` : ''}
                              </span>
                              <button onClick={() => handleVoidPayment(p.id)} title="Reverse payment" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', fontSize: 14, fontWeight: 800, padding: '0 2px', lineHeight: 1 }}>×</button>
                            </div>
                            <span style={{ color: '#4caf50', fontWeight: 600 }}>-{formatMoney(p.amount, p.currency)}</span>
                          </div>
                        ))}
                        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0 4px', fontWeight: 700, fontSize: 15 }}>
                          <span style={{ color: balance <= 0 ? '#4caf50' : 'var(--accent)' }}>Balance Due</span>
                          <span style={{ color: balance <= 0 ? '#4caf50' : 'var(--accent)' }}>{balance <= 0 ? 'PAID IN FULL' : formatMoney(balance, effectiveCur)}</span>
                        </div>
                      </>
                    );
                  })()}
                </div>
              </div>

              {/* Notes */}
              {selected.notes && (
                <div style={{ marginTop: 20, paddingTop: 16, borderTop: '1px solid var(--line)' }}>
                  <div className="section-label" style={{ marginBottom: 6 }}>
                    Notes
                  </div>
                  <p style={{ fontSize: 13, color: 'var(--muted)', margin: 0 }}>{selected.notes}</p>
                </div>
              )}

              {/* Standing shop terms (Settings → Invoice Terms) */}
              {invoiceTerms.trim() && (
                <div style={{ marginTop: 16, padding: '10px 14px', border: '1px solid var(--line)', borderLeft: '4px solid var(--accent)', borderRadius: 8 }}>
                  <div className="section-label" style={{ marginBottom: 6, color: 'var(--accent)' }}>
                    Terms
                  </div>
                  <p style={{ fontSize: 13, margin: 0, whiteSpace: 'pre-line' }}>{invoiceTerms.trim()}</p>
                </div>
              )}
            </div>
          </div>
        )}

        {!selected && !showForm && !loading && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 300, color: 'var(--muted)', fontSize: 14 }}>
            Select an invoice to view details
          </div>
        )}
      </div>

      {/* Send Modal — Email / SMS / WhatsApp / LINE / Telegram */}
      {emailModal && (() => {
        // Channel availability comes from the enabled-only, non-owner-safe
        // /api/messaging-channels-status endpoint (channelsEnabled state,
        // fetched when the modal opens) — never from shopSettings, which no
        // longer carries messaging data at all. LINE/Telegram are never
        // offered: send-message refuses both unconditionally (no verified
        // per-customer contact mapping exists yet; see
        // docs/SEND_MESSAGE_RECIPIENT_RESOLUTION.md).
        const channels: Array<{ id: 'email'|'sms'|'whatsapp'; icon: string; label: string; enabled: boolean }> = (
          [
            { id: 'email'    as const, icon: '✉️',  label: 'Email',    enabled: true },
            { id: 'sms'      as const, icon: '📱',  label: 'SMS',      enabled: !!channelsEnabled?.sms },
            { id: 'whatsapp' as const, icon: '💬',  label: 'WhatsApp', enabled: !!channelsEnabled?.whatsapp },
          ] as const
        ).filter(c => c.enabled) as Array<{ id: 'email'|'sms'|'whatsapp'; icon: string; label: string; enabled: boolean }>;
        const ch = emailModal.channel;
        const isEmail = ch === 'email';
        const sendLabel: Record<string, string> = { email: '✉️ Send PDF', sms: '📱 Send SMS', whatsapp: '💬 Send WhatsApp', line: '🟢 Send LINE', telegram: '✈️ Send Telegram' };
        const canSend = isEmail ? !!emailModal.email : true;
        return (
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <div style={{ background: 'var(--card)', borderRadius: 14, padding: 28, width: 460, maxWidth: '95vw', boxShadow: '0 8px 40px rgba(0,0,0,0.35)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
                <span style={{ fontSize: 22 }}>📤</span>
                <div>
                  <div style={{ fontSize: 17, fontWeight: 800 }}>Send Invoice to Customer</div>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>{emailModal.invoice.invoiceNumber} · {emailModal.invoice.customerName}</div>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, marginBottom: 20, flexWrap: 'wrap' }}>
                {channels.map(c => (
                  <button key={c.id} onClick={() => setEmailModal(m => m ? { ...m, channel: c.id } : null)}
                    style={{ padding: '6px 14px', borderRadius: 20, border: `1.5px solid ${ch === c.id ? 'var(--accent)' : 'var(--line)'}`, background: ch === c.id ? 'rgba(204,0,0,0.08)' : 'transparent', color: ch === c.id ? 'var(--accent)' : 'var(--text)', fontWeight: ch === c.id ? 700 : 500, fontSize: 13, cursor: 'pointer', transition: 'all 0.15s' }}>
                    {c.icon} {c.label}
                  </button>
                ))}
              </div>
              {isEmail && <>
                <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 14 }}>
                  A PDF copy will be emailed with the invoice attached.
                  {needsWatermark(planStatus) && <span style={{ display: 'block', marginTop: 4, color: '#d97706' }}>⚠️ Trial mode — PDF will include watermark.</span>}
                </div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 6 }}>Customer Email</label>
                <input type="email" value={emailModal.email} onChange={e => setEmailModal(m => m ? { ...m, email: e.target.value } : null)}
                  placeholder="customer@email.com" autoFocus
                  style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: `1.5px solid ${emailModal.email ? 'var(--line)' : '#ef4444'}`, background: 'var(--surface)', color: 'var(--fg)', fontSize: 14, boxSizing: 'border-box' }} />
                {!emailModal.originalEmail && emailModal.email && emailModal.customerId && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, cursor: 'pointer', fontSize: 13 }}>
                    <input type="checkbox" checked={emailModal.saveEmail} onChange={e => setEmailModal(m => m ? { ...m, saveEmail: e.target.checked } : null)} style={{ width: 15, height: 15 }} />
                    <span>Save this email to the customer record</span>
                  </label>
                )}
                {!emailModal.email && <div style={{ fontSize: 12, color: '#ef4444', marginTop: 8 }}>⚠️ Enter an email address to send.</div>}
              </>}
              {!isEmail && <>
                <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 14 }}>
                  A text summary of the invoice details will be sent to the phone number on file for this
                  customer. Configure credentials in <strong>Settings → Messaging</strong>. If no phone
                  number is on file, add one to the customer record first.
                </div>
              </>}
              <div style={{ display: 'flex', gap: 10, marginTop: 22, justifyContent: 'flex-end' }}>
                <button onClick={() => setEmailModal(null)}
                  style={{ padding: '9px 20px', borderRadius: 999, border: '1px solid var(--line)', background: 'transparent', color: 'var(--fg)', cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
                  Cancel
                </button>
                <button disabled={!canSend || emailModal.sending} onClick={isEmail ? handleSendEmail : handleSendMessage}
                  onMouseEnter={e => { if (canSend && !emailModal.sending) { e.currentTarget.style.background = 'linear-gradient(135deg,#1e88e5,#1565c0)'; e.currentTarget.style.color = '#fff'; } }}
                  onMouseLeave={e => { if (canSend && !emailModal.sending) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#1565c0'; } }}
                  style={{ padding: '9px 22px', borderRadius: 999, border: canSend && !emailModal.sending ? '2px solid #1565c0' : 'none', background: canSend && !emailModal.sending ? 'transparent' : '#9ca3af', color: canSend && !emailModal.sending ? '#1565c0' : '#fff', cursor: canSend && !emailModal.sending ? 'pointer' : 'not-allowed', fontSize: 13, fontWeight: 700, transition: 'all 0.15s' }}>
                  {emailModal.sending ? '⟳ Sending…' : (sendLabel[ch] ?? 'Send')}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Payment Method Modal ── */}
      {payModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 1300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div style={{ background: 'var(--card)', borderRadius: 16, width: '100%', maxWidth: 460, boxShadow: '0 16px 60px rgba(0,0,0,0.35)', overflow: 'hidden' }}>
            {/* Header */}
            <div style={{ background: 'var(--accent)', padding: '18px 24px' }}>
              <div style={{ fontSize: 16, fontWeight: 800, color: '#fff' }}>Record Payment — {payModal.inv.invoiceNumber}</div>
              <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.85)', marginTop: 2 }}>{payModal.inv.customerName} · {payModal.inv.vehicle}</div>
            </div>
            <div style={{ padding: '20px 24px' }}>
              {/* Total due */}
              <div style={{ background: 'var(--surface-soft)', borderRadius: 10, padding: '12px 16px', marginBottom: 18, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 13, color: 'var(--muted)', fontWeight: 600 }}>Amount Due</span>
                <span style={{ fontSize: 20, fontWeight: 800, color: 'var(--accent)' }}>{formatMoney(payModal.total, payModal.currency)}</span>
              </div>

              {/* Mode selector */}
              <div className="section-label" style={{ marginBottom: 8 }}>Payment Method</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginBottom: 18 }}>
                {(['Cash', 'Card', 'QR Code'] as const).map(m => (
                  <button key={m} type="button"
                    onClick={() => setPayModal(pm => pm ? { ...pm, mode: m } : null)}
                    style={{ padding: '10px 6px', borderRadius: 999, border: payModal.mode === m ? '2px solid var(--accent)' : '2px solid var(--line)', background: payModal.mode === m ? 'rgba(204,0,0,0.07)' : 'var(--surface)', color: payModal.mode === m ? 'var(--accent)' : 'var(--text)', fontWeight: payModal.mode === m ? 800 : 600, fontSize: 13, cursor: 'pointer' }}>
                    {m === 'Cash' ? '💵 Cash' : m === 'Card' ? '💳 Card' : '📱 QR Code'}
                  </button>
                ))}
              </div>

              {/* Card type + reference */}
              {payModal.mode === 'Card' && (
                <>
                  <div style={{ marginBottom: 14 }}>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', display: 'block', marginBottom: 4 }}>Card Type</label>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      {(['Credit', 'Debit'] as const).map(ct => (
                        <button key={ct} type="button"
                          onClick={() => setPayModal(pm => pm ? { ...pm, cardType: ct } : null)}
                          style={{ padding: '9px 6px', borderRadius: 8, border: payModal.cardType === ct ? '2px solid var(--accent)' : '1px solid var(--line)', background: payModal.cardType === ct ? 'rgba(204,0,0,0.07)' : 'var(--surface)', color: payModal.cardType === ct ? 'var(--accent)' : 'var(--text)', fontWeight: payModal.cardType === ct ? 800 : 600, fontSize: 13, cursor: 'pointer' }}>
                          💳 {ct}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div style={{ marginBottom: 18 }}>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', display: 'block', marginBottom: 4 }}>Card Reference / Last 4 Digits (optional)</label>
                    <input value={payModal.ref} onChange={e => setPayModal(pm => pm ? { ...pm, ref: e.target.value } : null)}
                      placeholder="e.g. Auth #123456 or •••• 4242"
                      style={{ width: '100%', border: '1px solid var(--line)', borderRadius: 8, padding: '9px 12px', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, boxSizing: 'border-box' }} />
                  </div>
                </>
              )}

              {/* QR ref */}
              {payModal.mode === 'QR Code' && (
                <div style={{ marginBottom: 18 }}>
                  <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', display: 'block', marginBottom: 4 }}>QR Reference / Transaction ID (optional)</label>
                  <input value={payModal.ref} onChange={e => setPayModal(pm => pm ? { ...pm, ref: e.target.value } : null)}
                    placeholder="e.g. TXN-123456…"
                    style={{ width: '100%', border: '1px solid var(--line)', borderRadius: 8, padding: '9px 12px', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, boxSizing: 'border-box' }} />
                </div>
              )}

              {error && <div style={{ color: '#ef4444', fontSize: 12, marginBottom: 12, fontWeight: 600 }}>{error}</div>}

              <div style={{ display: 'flex', gap: 10, borderTop: '1px solid var(--line)', paddingTop: 16 }}>
                <button type="button" onClick={() => { setPayModal(null); setError(''); }} style={{ flex: 1, padding: '10px', borderRadius: 999, border: '1px solid var(--line)', background: 'transparent', color: 'var(--text)', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>Cancel</button>
                <button type="button" onClick={handlePayConfirm} disabled={payModal.saving}
                  onMouseEnter={e => { if (!payModal.saving) { e.currentTarget.style.background = 'var(--accent)'; e.currentTarget.style.color = '#fff'; } }}
                  onMouseLeave={e => { if (!payModal.saving) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--accent)'; } }}
                  style={{ flex: 2, padding: '10px', borderRadius: 999, border: '2px solid var(--accent)', background: 'transparent', color: 'var(--accent)', fontWeight: 800, fontSize: 14, cursor: payModal.saving ? 'not-allowed' : 'pointer', opacity: payModal.saving ? 0.7 : 1, boxShadow: payModal.saving ? 'none' : '0 3px 10px rgba(204,0,0,0.35)', transition: 'background 0.15s, color 0.15s' }}>
                  {payModal.saving ? 'Recording…' : `✓ Confirm ${payModal.mode} Payment`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

    </>
  );
}
