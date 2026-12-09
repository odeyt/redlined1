'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '@/lib/supabase';
import { getReportShopIds } from '@/lib/shopStore';
import { formatMoney } from '@/lib/currencies';
import { errorMessage } from '@/lib/errorMessage';
import { LINE_TYPE_OPTIONS, asLineType } from '@/lib/domain/lineType';
import type { InvoiceLine } from '@/lib/domain/invoiceMath';
import { updateInvoice } from '@/services/invoiceService';
import {
  AMOUNT_KEYS, buildSalesTaxReport, currentMonth, queryRange, salesTaxCsv, withLineType,
  type Amounts, type SalesTaxReport as Report, type UnclassifiedLine,
} from '@/lib/reports/salesTax';

const COLUMNS = 'number, customer, status, paid_date, lines, discount, shop_supplies, tax_rate, currency';
const PAGE = 1000;

const LABELS: Record<keyof Amounts, string> = {
  parts: 'Parts', labor: 'Labor', other: 'Other', unclassified: 'Unclassified',
  discount: 'Discount', shopSupplies: 'Supplies', tax: 'Tax', total: 'Total',
};

/** Parts, labor, tax and total always show; the rest only when something is in them. */
function visibleKeys(report: Report): (keyof Amounts)[] {
  return AMOUNT_KEYS.filter(k =>
    ['parts', 'labor', 'tax', 'total'].includes(k) || report.rows.some(r => r[k] !== 0));
}

async function fetchRows(shopId: string, month: string): Promise<Record<string, unknown>[]> {
  const { from, to } = queryRange(month);
  const out: Record<string, unknown>[] = [];
  for (let start = 0; ; start += PAGE) {
    const { data, error } = await supabase
      .from('invoices')
      .select(COLUMNS)
      .in('shop_id', getReportShopIds(shopId))
      .eq('status', 'Paid')
      .gte('paid_date', from)
      .lt('paid_date', to)
      .order('number')
      .range(start, start + PAGE - 1);
    if (error) throw error;
    out.push(...((data ?? []) as Record<string, unknown>[]));
    if ((data ?? []).length < PAGE) return out;
  }
}

/** Paid invoices with no paid date can't be placed in any month. */
async function fetchUndated(shopId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('invoices')
    .select('number')
    .in('shop_id', getReportShopIds(shopId))
    .eq('status', 'Paid')
    .is('paid_date', null)
    .order('number');
  if (error) throw error;
  return (data ?? []).map(r => r.number as string);
}

async function readLines(shopId: string, invoiceNumber: string): Promise<InvoiceLine[]> {
  const { data, error } = await supabase
    .from('invoices')
    .select('lines')
    .eq('number', invoiceNumber)
    .in('shop_id', getReportShopIds(shopId))
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error(`${invoiceNumber} was not found.`);
  return (data.lines ?? []) as InvoiceLine[];
}

const cell: React.CSSProperties = { padding: '6px 8px', borderBottom: '1px solid #8884', textAlign: 'left' };
const money: React.CSSProperties = { ...cell, textAlign: 'right', whiteSpace: 'nowrap' };

function ReportTables({ report, undated }: { report: Report; undated: string[] }) {
  const keys = visibleKeys(report);
  return (
    <>
      <div style={{ marginBottom: 8, fontWeight: 700 }}>
        Total invoices closed: {report.invoiceCount}
      </div>

      {report.toClassify.length > 0 && (
        <p style={{ color: '#b45309', fontWeight: 600 }}>
          Parts and labor totals are incomplete: {report.toClassify.length} invoice(s) have unclassified lines.
        </p>
      )}
      {report.assumedTaxRate.length > 0 && (
        <p style={{ color: '#b45309' }}>
          No tax rate is stored on {report.assumedTaxRate.join(', ')}; the app assumes 8%. Check what was actually charged.
        </p>
      )}
      {report.rows.some(r => r.untaxedCurrency) && (
        <p style={{ color: '#b45309' }}>* Lines in a second currency: no tax is calculated on them.</p>
      )}
      {undated.length > 0 && (
        <p style={{ color: '#b45309' }}>
          Not in any month, because they are marked Paid with no paid date: {undated.join(', ')}.
        </p>
      )}

      {report.rows.length === 0 ? (
        <p>No invoices were closed (paid) in this month.</p>
      ) : (
        <>
          <div style={{ overflowX: 'auto', marginBottom: 20 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr>
                  <th style={cell}>Summary</th>
                  {keys.map(k => <th key={k} style={money}>{LABELS[k]}</th>)}
                </tr>
              </thead>
              <tbody>
                {report.summaries.map(s => (
                  <tr key={s.currency} style={{ fontWeight: 800 }}>
                    <td style={cell}>{s.currency}</td>
                    {keys.map(k => <td key={k} style={money}>{formatMoney(s[k], s.currency)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr>
                  <th style={cell}>Invoice</th>
                  <th style={cell}>Customer</th>
                  <th style={cell}>Closed</th>
                  {keys.map(k => <th key={k} style={money}>{LABELS[k]}</th>)}
                </tr>
              </thead>
              <tbody>
                {report.rows.map(r => (
                  <tr key={`${r.invoiceNumber}-${r.currency}`}>
                    <td style={cell}>{r.invoiceNumber}{r.untaxedCurrency ? ' *' : ''}</td>
                    <td style={cell}>{r.customer}</td>
                    <td style={{ ...cell, whiteSpace: 'nowrap' }}>{r.closedDate}</td>
                    {keys.map(k => <td key={k} style={money}>{formatMoney(r[k], r.currency)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

export function SalesTaxReport({ shopId, shopName }: { shopId: string; shopName: string }) {
  const [month, setMonth] = useState(() => currentMonth());
  const [report, setReport] = useState<Report | null>(null);
  const [undated, setUndated] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState('');
  const [printing, setPrinting] = useState(false);
  const request = useRef(0); // only the latest request may update the screen

  const load = useCallback(async () => {
    const req = ++request.current;
    setLoading(true);
    setError('');
    try {
      const [rows, missing] = await Promise.all([fetchRows(shopId, month), fetchUndated(shopId)]);
      if (req !== request.current) return;
      setReport(buildSalesTaxReport(rows, month));
      setUndated(missing);
    } catch (e) {
      if (req !== request.current) return;
      // No figures at all beats last month's figures under this month's name.
      setReport(null);
      setError(errorMessage(e, 'Could not load the sales tax report.'));
    } finally {
      if (req === request.current) setLoading(false);
    }
  }, [shopId, month]);

  useEffect(() => { load(); }, [load]);

  /** Changes one line's type on the stored invoice. No amount is touched. */
  async function classify(invoiceNumber: string, target: UnclassifiedLine, value: string) {
    const type = asLineType(value);
    if (!type) return;
    setSaving(`${invoiceNumber}:${target.index}`);
    setError('');
    try {
      const lines = withLineType(await readLines(shopId, invoiceNumber), target.index, target.line, type);
      if (!lines) {
        await load();
        throw new Error(`${invoiceNumber} changed since this page loaded. Check it and try again.`);
      }
      await updateInvoice(invoiceNumber, { lines });
      // An update that matches no row reports success, so read it back.
      const saved = await readLines(shopId, invoiceNumber);
      if (saved[target.index]?.type !== type) throw new Error(`${invoiceNumber} was not saved.`);
      await load();
    } catch (e) {
      setError(errorMessage(e, 'Could not save the line type.'));
    } finally {
      setSaving('');
    }
  }

  function download() {
    if (!report) return;
    // The BOM lets Excel read Lao and Thai names.
    const blob = new Blob(['﻿' + salesTaxCsv(report, month, shopName)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${shopName.replace(/\s+/g, '-')}-Sales-Tax-${month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const ready = report !== null && !loading;

  return (
    <div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
        <label style={{ fontSize: 13, fontWeight: 700 }}>
          Month{' '}
          <input type="month" value={month} onChange={e => { if (e.target.value) setMonth(e.target.value); }}
            style={{ padding: '6px 10px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)' }} />
        </label>
        <button type="button" className="mini-btn primary" disabled={!ready} onClick={download}>Download CSV</button>
        <button type="button" className="mini-btn" disabled={!ready} onClick={() => setPrinting(true)}>Print / Save PDF</button>
      </div>

      <p style={{ fontSize: 12, color: 'var(--muted)' }}>
        Invoices marked Paid, counted on the day they were paid.
      </p>

      {error && <p role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}
      {loading && <p style={{ color: 'var(--muted)' }}>Loading…</p>}

      {ready && (
        <>
          <ReportTables report={report} undated={undated} />

          {report.toClassify.length > 0 && (
            <div style={{ marginTop: 24 }}>
              <h3>Classify lines</h3>
              <p style={{ fontSize: 12, color: 'var(--muted)' }}>
                Choosing a type saves it on the invoice. Amounts, tax and status do not change.
              </p>
              {report.toClassify.map(inv => (
                <div key={inv.invoiceNumber} style={{ marginBottom: 12 }}>
                  <strong>{inv.invoiceNumber}</strong> — {inv.customer}
                  {inv.lines.map(u => (
                    <div key={u.index} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginTop: 4 }}>
                      <select
                        aria-label={`Type of ${u.line.description} on ${inv.invoiceNumber}`}
                        value=""
                        disabled={saving !== ''}
                        onChange={e => classify(inv.invoiceNumber, u, e.target.value)}
                        style={{ padding: '4px 6px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)' }}>
                        <option value="">Type…</option>
                        {LINE_TYPE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                      <span>{u.line.description || '(no description)'}</span>
                      <span style={{ color: 'var(--muted)' }}>
                        {formatMoney((Number(u.line.qty) || 0) * (Number(u.line.rate) || 0), u.currency)}
                      </span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {printing && report && createPortal(
        <div className="print-overlay" style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'rgba(0,0,0,0.6)', overflow: 'auto', padding: 16 }}>
          <div className="print-content" style={{ background: '#fff', color: '#000', maxWidth: 900, margin: '0 auto', padding: 24, borderRadius: 8 }}>
            <div className="no-print" style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="mini-btn primary" onClick={() => window.print()}>Print</button>
              <button type="button" className="mini-btn" onClick={() => setPrinting(false)}>Close</button>
            </div>
            <h2 style={{ margin: '0 0 4px' }}>{shopName} — Sales Tax Report</h2>
            <p style={{ marginTop: 0 }}>{month} · invoices counted on the day they were paid</p>
            <ReportTables report={report} undated={undated} />
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
