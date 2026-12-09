'use client';

/**
 * Reports → Staff Production: what each technician produced in the chosen
 * period. Counting rules live in lib/reports/staffProduction.ts.
 * Behind the `staff_production_report` flag (default OFF). Read-only.
 */
import { Fragment, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Panel } from '@/components/Panel';
import { getReportShopIds } from '@/lib/shopStore';
import { formatMoneyTotals, sumMoney } from '@/lib/currencies';
import {
  buildStaffProduction, UNASSIGNED,
  type SpJobCard, type SpRepairOrder, type SpTimeEntry, type StaffProductionReport, type StaffRow,
} from '@/lib/reports/staffProduction';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const RO_COLUMNS = 'id, ro_number, job_card_id, technician, status, labor_hours, labor_rate, parts_total, parts, currency, opened_date, closed_date, concern, notes, customer_name, vehicle';

const hrs = (h: number) => `${h.toFixed(1)} h`;
const pct = (e: number | null) => (e === null ? '—' : `${Math.round(e * 100)}%`);
const days = (d: number | null) => (d === null ? '—' : `${d.toFixed(1)} d`);
const date = (iso: string) => new Date(iso).toLocaleDateString();

function efficiencyColor(e: number | null): string {
  if (e === null) return 'var(--muted)';
  if (e >= 0.85) return '#16a34a';
  if (e >= 0.6) return '#ca8a04';
  return '#dc2626';
}

function csvCell(v: string | number): string {
  return `"${String(v).replace(/"/g, '""')}"`;
}

export function StaffProductionReport({ shopId, month, year, shopName }: {
  shopId: string;
  /** 1–12, or 0 for the whole year. */
  month: number;
  year: number;
  shopName: string;
}) {
  const [report, setReport] = useState<StaffProductionReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const req = useRef(0); // only the latest request may update the screen

  const start = month > 0 ? new Date(year, month - 1, 1) : new Date(year, 0, 1);
  const end = month > 0 ? new Date(year, month, 1) : new Date(year + 1, 0, 1);
  const periodLabel = month > 0 ? `${MONTHS[month - 1]} ${year}` : `${year}`;

  useEffect(() => {
    const id = ++req.current;
    setLoading(true);
    setError('');
    const shopIds = getReportShopIds(shopId);
    (async () => {
      try {
        const [roRes, jcRes, cjRes, teRes] = await Promise.all([
          supabase.from('repair_orders').select(RO_COLUMNS).in('shop_id', shopIds),
          supabase.from('job_cards').select('id, technicians, notes').in('shop_id', shopIds),
          supabase.from('closed_jobs').select('id, technicians, notes').in('shop_id', shopIds),
          supabase.from('time_entries').select('technician_name, clock_in, clock_out').in('shop_id', shopIds)
            .gte('clock_in', start.toISOString()).lt('clock_in', end.toISOString()),
        ]);
        const err = roRes.error || jcRes.error || cjRes.error || teRes.error;
        if (err) throw err;
        const jobCards = new Map<string, SpJobCard>();
        for (const j of [...(jcRes.data ?? []), ...(cjRes.data ?? [])] as SpJobCard[]) jobCards.set(j.id, j);
        const built = buildStaffProduction({
          ros: (roRes.data ?? []) as SpRepairOrder[],
          jobCards: [...jobCards.values()],
          timeEntries: (teRes.data ?? []) as SpTimeEntry[],
          start, end,
        });
        if (id === req.current) setReport(built);
      } catch (e) {
        if (id === req.current) setError(e instanceof Error ? e.message : 'Could not load staff production.');
      } finally {
        if (id === req.current) setLoading(false);
      }
    })();
  }, [shopId, month, year]); // eslint-disable-line react-hooks/exhaustive-deps

  function exportCsv() {
    if (!report) return;
    const header = ['Technician', 'ROs Completed', 'Billed Hours', 'Clocked Hours', 'Efficiency', 'Labour Value', 'Parts Value', 'Avg Days to Finish', 'Comebacks', 'Open ROs Now'];
    const lines = report.rows.map(r => [
      r.name, r.completed, r.billedHours.toFixed(2), r.clockedHours.toFixed(2), pct(r.efficiency),
      formatMoneyTotals(r.labor), formatMoneyTotals(r.parts), r.avgDaysToFinish === null ? '' : r.avgDaysToFinish.toFixed(1),
      r.comebacks, r.openNow,
    ]);
    const csv = [header, ...lines].map(l => l.map(csvCell).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${shopName.replace(/\s+/g, '-')}-Staff-Production-${periodLabel.replace(/\s+/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (loading && !report) return <p style={{ color: 'var(--muted)' }}>Loading staff production…</p>;
  if (error) return <p style={{ color: 'var(--danger)' }}>{error}</p>;
  if (!report) return null;

  const t = report.totals;
  const efficiency = t.clockedHours > 0 ? t.billedHours / t.clockedHours : null;
  const cards = [
    { label: 'ROs Completed', value: String(t.completed), color: '#16a34a' },
    { label: 'Billed Hours', value: hrs(t.billedHours), color: '#2563eb' },
    { label: 'Clocked Hours', value: hrs(t.clockedHours), color: 'var(--text)' },
    { label: 'Efficiency', value: pct(efficiency), color: efficiencyColor(efficiency) },
    { label: 'Labour + Parts', value: formatMoneyTotals(sumMoney([t.labor, t.parts])), color: 'var(--text)', small: true },
    { label: 'Comebacks', value: String(t.comebacks), color: t.comebacks > 0 ? '#ea580c' : 'var(--text)' },
  ];

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 12, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 13, color: 'var(--muted)' }}>
          Work completed in <strong style={{ color: 'var(--text)' }}>{periodLabel}</strong>, by repair order completion date.
        </div>
        <button className="btn btn-primary" onClick={exportCsv} disabled={report.rows.length === 0}>⬇ Export CSV</button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 16 }}>
        {cards.map(c => (
          <div key={c.label} className="card card-hero" style={{ padding: 16 }}>
            <div style={{ fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.07em' }}>{c.label}</div>
            <div style={{ fontSize: c.small ? 15 : 24, fontWeight: 800, color: c.color, marginTop: 6 }}>{c.value}</div>
          </div>
        ))}
      </div>

      {report.completedWithoutHours > 0 && (
        <p style={{ fontSize: 12, color: '#b45309', background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.35)', borderRadius: 8, padding: '8px 12px', marginBottom: 14 }}>
          ⚠ {report.completedWithoutHours} of {t.completed} completed RO{t.completed === 1 ? '' : 's'} in {periodLabel} {report.completedWithoutHours === 1 ? 'has' : 'have'} no labour hours recorded, so billed hours, efficiency and labour value read low.
          Record labour hours on each RO before it is signed off.
        </p>
      )}

      <Panel title="Staff Production" hint="Click a technician to see their repair orders">
        {report.rows.length === 0 ? (
          <p style={{ color: 'var(--muted)', fontSize: 13 }}>No completed repair orders or clocked time in {periodLabel}.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Technician</th><th>ROs Done</th><th>Billed Hrs</th><th>Clocked Hrs</th><th>Efficiency</th>
                  <th>Labour</th><th>Parts</th><th>Avg Days</th><th>Comebacks</th><th>Open Now</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map(r => <StaffRowView key={r.name} r={r} open={expanded === r.name} onToggle={() => setExpanded(expanded === r.name ? null : r.name)} />)}
              </tbody>
            </table>
          </div>
        )}
        <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 12, lineHeight: 1.5 }}>
          A job shared by several technicians counts as a completed RO for each of them; its hours and value are split equally.
          Clocked hours come from Time Tracking. Efficiency = billed ÷ clocked hours.
          Comebacks are return jobs opened in the period, counted against the technicians of the original job
          {report.unattributedComebacks > 0 ? ` (${report.unattributedComebacks} could not be traced to an original job)` : ''}.
          Money is shown per currency, not converted.
        </p>
      </Panel>
    </>
  );
}

function StaffRowView({ r, open, onToggle }: { r: StaffRow; open: boolean; onToggle: () => void }) {
  return (
    <Fragment>
      <tr onClick={onToggle} style={{ cursor: 'pointer', background: open ? 'var(--surface-soft)' : undefined }}>
        <td><strong style={{ color: r.name === UNASSIGNED ? 'var(--muted)' : undefined }}>{open ? '▾' : '▸'} {r.name}</strong></td>
        <td><strong>{r.completed}</strong></td>
        <td>{hrs(r.billedHours)}</td>
        <td>{r.clockedHours > 0 ? hrs(r.clockedHours) : '—'}</td>
        <td style={{ fontWeight: 700, color: efficiencyColor(r.efficiency) }}>{pct(r.efficiency)}</td>
        <td style={{ fontSize: 12 }}>{formatMoneyTotals(r.labor)}</td>
        <td style={{ fontSize: 12 }}>{formatMoneyTotals(r.parts)}</td>
        <td>{days(r.avgDaysToFinish)}</td>
        <td style={{ color: r.comebacks > 0 ? '#ea580c' : undefined, fontWeight: r.comebacks > 0 ? 700 : undefined }}>{r.comebacks}</td>
        <td>{r.openNow}</td>
      </tr>
      {open && (
        <tr>
          <td colSpan={10} style={{ background: 'var(--surface-soft)', padding: '8px 14px 14px' }}>
            {r.jobs.length === 0 ? (
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>No repair orders completed in this period.</span>
            ) : (
              <table style={{ fontSize: 12 }}>
                <thead><tr><th>RO</th><th>Customer</th><th>Vehicle</th><th>Completed</th><th>Days</th><th>Hours (share)</th><th>Value (share)</th></tr></thead>
                <tbody>
                  {r.jobs.map(j => (
                    <tr key={j.roNumber}>
                      <td><strong>{j.roNumber}</strong></td>
                      <td>{j.customer || '—'}</td>
                      <td>{j.vehicle || '—'}</td>
                      <td>{date(j.closedDate)}</td>
                      <td>{days(j.daysToFinish)}</td>
                      <td>{hrs(j.hours)}{j.sharedWith > 1 ? <span style={{ color: 'var(--muted)' }}> · shared ÷{j.sharedWith}</span> : null}</td>
                      <td>{formatMoneyTotals(j.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </td>
        </tr>
      )}
    </Fragment>
  );
}
