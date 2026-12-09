/**
 * Staff production: what each technician produced in a period.
 *
 * The repair order is the record of the work (who did it, labour hours,
 * parts, sign-off), so production is counted from repair orders completed in
 * the period, by their completion date, the same as the other reports. Where
 * an RO names no technician, the technicians on its job card stand in.
 *
 * A job worked by several technicians counts as one completed job for each of
 * them; its billed hours and money are split equally between them, so the
 * shop's totals still add up. (Owner's default, 2026-12-09.)
 *
 * Clocked hours come from Time Tracking. Efficiency is billed ÷ clocked, the
 * usual shop measure. Comebacks are return jobs opened in the period, counted
 * against the technicians of the ORIGINAL job when it can be identified.
 *
 * Money stays per currency (see lib/currencies); nothing is converted. Pure:
 * no I/O, so it is tested directly.
 */
import { addMoney, type MoneyTotals } from '@/lib/currencies';
import { calcROTotal } from '@/lib/domain/repairOrderMath';

export interface SpRepairOrder {
  id: string;
  ro_number: string | null;
  job_card_id: string | null;
  technician: string | null;
  status: string | null;
  labor_hours: number | string | null;
  labor_rate: number | string | null;
  parts_total: number | string | null;
  /** Parts lines; when present they price the parts, as on the RO screen. */
  parts?: ReadonlyArray<{ qty?: number | null; unitCost?: number | null }> | null;
  currency: string | null;
  opened_date: string | null;
  closed_date: string | null;
  concern: string | null;
  notes: string | null;
  customer_name: string | null;
  vehicle: string | null;
}

export interface SpJobCard {
  id: string;
  technicians: string[] | null;
  notes: string | null;
}

export interface SpTimeEntry {
  technician_name: string | null;
  clock_in: string | null;
  clock_out: string | null;
}

export interface StaffJob {
  roNumber: string;
  customer: string;
  vehicle: string;
  closedDate: string;
  /** This technician's share of the billed hours. */
  hours: number;
  /** How many technicians shared the job. */
  sharedWith: number;
  daysToFinish: number | null;
  value: MoneyTotals;
}

export interface StaffRow {
  name: string;
  completed: number;
  billedHours: number;
  clockedHours: number;
  /** billed ÷ clocked, or null when nothing was clocked. */
  efficiency: number | null;
  labor: MoneyTotals;
  parts: MoneyTotals;
  avgDaysToFinish: number | null;
  comebacks: number;
  openNow: number;
  jobs: StaffJob[];
}

export interface StaffProductionReport {
  rows: StaffRow[];
  totals: {
    completed: number;
    billedHours: number;
    clockedHours: number;
    labor: MoneyTotals;
    parts: MoneyTotals;
    comebacks: number;
    openNow: number;
  };
  /** Completed ROs in the period with no labour hours recorded. */
  completedWithoutHours: number;
  /** Return jobs whose original job could not be identified. */
  unattributedComebacks: number;
}

export const UNASSIGNED = 'Unassigned';
const DONE = new Set(['complete', 'closed']);
const VOID = 'void';
const DAY_MS = 86_400_000;
const MAX_SHIFT_HOURS = 24;

const RETURN_JOB = /RETURN JOB/i;
const ORIGINAL_REF = /Original:\s*((?:JC|RO)-[A-Za-z0-9-]*[A-Za-z0-9])/i;

/** Technician names from an RO's free-text field: "Beck, Popeye; Yoeun". */
export function splitTechnicians(s: string | null | undefined): string[] {
  return (s ?? '').split(/[,;/]+/).map(t => t.trim()).filter(Boolean);
}

const keyOf = (name: string) => name.trim().toLowerCase();
const inPeriod = (iso: string | null, start: number, end: number) => {
  if (!iso) return false;
  const t = Date.parse(iso);
  return Number.isFinite(t) && t >= start && t < end;
};
const status = (ro: SpRepairOrder) => (ro.status ?? '').trim().toLowerCase();

/** Labour and parts in the RO's own currency, priced exactly as the RO screen does (calcROTotal). */
function roMoney(ro: SpRepairOrder): { currency: string | null; labor: number; parts: number } {
  const laborHours = Number(ro.labor_hours ?? 0) || 0;
  const laborRate = Number(ro.labor_rate ?? 0) || 0;
  const parts = Array.isArray(ro.parts)
    ? ro.parts.map(p => ({ qty: Number(p?.qty ?? 0) || 0, unitCost: Number(p?.unitCost ?? 0) || 0 }))
    : undefined;
  const total = calcROTotal({ laborHours, laborRate, partsTotal: Number(ro.parts_total ?? 0) || 0, parts });
  const labor = laborHours * laborRate;
  return { currency: ro.currency, labor, parts: total - labor };
}

export function buildStaffProduction(input: {
  ros: readonly SpRepairOrder[];
  jobCards: readonly SpJobCard[];
  timeEntries: readonly SpTimeEntry[];
  /** Period start, inclusive. */
  start: Date;
  /** Period end, exclusive. */
  end: Date;
}): StaffProductionReport {
  const start = input.start.getTime();
  const end = input.end.getTime();
  const jobCardById = new Map(input.jobCards.map(j => [j.id, j]));
  const roByNumber = new Map<string, SpRepairOrder>();
  const roByJobCard = new Map<string, SpRepairOrder>();
  for (const ro of input.ros) {
    if (ro.ro_number) roByNumber.set(ro.ro_number.toUpperCase(), ro);
    if (ro.job_card_id) roByJobCard.set(ro.job_card_id, ro);
  }

  const techsOf = (ro: SpRepairOrder): string[] => {
    const own = splitTechnicians(ro.technician);
    if (own.length > 0) return own;
    const jc = ro.job_card_id ? jobCardById.get(ro.job_card_id) : undefined;
    return (jc?.technicians ?? []).map(t => t.trim()).filter(Boolean);
  };

  type Acc = StaffRow & { daysSum: number; daysCount: number };
  const rows = new Map<string, Acc>();
  const row = (name: string): Acc => {
    const k = keyOf(name);
    let r = rows.get(k);
    if (!r) {
      r = {
        name: name.trim(), completed: 0, billedHours: 0, clockedHours: 0, efficiency: null,
        labor: {}, parts: {}, avgDaysToFinish: null, comebacks: 0, openNow: 0, jobs: [],
        daysSum: 0, daysCount: 0,
      };
      rows.set(k, r);
    }
    return r;
  };

  const totals = { completed: 0, billedHours: 0, clockedHours: 0, labor: {} as MoneyTotals, parts: {} as MoneyTotals, comebacks: 0, openNow: 0 };
  let completedWithoutHours = 0;
  let unattributedComebacks = 0;

  for (const ro of input.ros) {
    const st = status(ro);
    if (st === VOID) continue;
    const techs = techsOf(ro);
    const credited = techs.length > 0 ? techs : [UNASSIGNED];

    // ── Open right now (not period-bound) ──
    if (!DONE.has(st)) {
      for (const t of credited) row(t).openNow += 1;
      totals.openNow += 1;
    }

    // ── Completed in the period ──
    if (DONE.has(st) && inPeriod(ro.closed_date, start, end)) {
      const hours = Number(ro.labor_hours ?? 0) || 0;
      const v = roMoney(ro);
      const share = 1 / credited.length;
      const opened = ro.opened_date ? Date.parse(ro.opened_date) : NaN;
      const closed = Date.parse(ro.closed_date as string);
      const days = Number.isFinite(opened) && closed >= opened ? (closed - opened) / DAY_MS : null;

      totals.completed += 1;
      totals.billedHours += hours;
      addMoney(totals.labor, v.currency, v.labor);
      addMoney(totals.parts, v.currency, v.parts);
      if (hours <= 0) completedWithoutHours += 1;

      for (const t of credited) {
        const r = row(t);
        r.completed += 1;
        r.billedHours += hours * share;
        addMoney(r.labor, v.currency, v.labor * share);
        addMoney(r.parts, v.currency, v.parts * share);
        if (days !== null) { r.daysSum += days; r.daysCount += 1; }
        const value: MoneyTotals = {};
        addMoney(value, v.currency, (v.labor + v.parts) * share);
        r.jobs.push({
          roNumber: ro.ro_number ?? ro.id,
          customer: ro.customer_name ?? '',
          vehicle: ro.vehicle ?? '',
          closedDate: ro.closed_date as string,
          hours: hours * share,
          sharedWith: credited.length,
          daysToFinish: days,
          value,
        });
      }
    }

    // ── Comebacks: return jobs opened in the period, charged to the original job's technicians ──
    if (inPeriod(ro.opened_date, start, end)) {
      const jc = ro.job_card_id ? jobCardById.get(ro.job_card_id) : undefined;
      const text = [ro.concern, ro.notes, jc?.notes].filter(Boolean).join('\n');
      if (RETURN_JOB.test(text)) {
        totals.comebacks += 1;
        const ref = ORIGINAL_REF.exec(text)?.[1]?.toUpperCase();
        let originalTechs: string[] = [];
        if (ref?.startsWith('RO-')) {
          const orig = roByNumber.get(ref);
          if (orig) originalTechs = techsOf(orig);
        } else if (ref?.startsWith('JC-')) {
          const origRo = roByJobCard.get(ref);
          originalTechs = origRo ? techsOf(origRo) : (jobCardById.get(ref)?.technicians ?? []).map(t => t.trim()).filter(Boolean);
        }
        const unique = [...new Map(originalTechs.map(t => [keyOf(t), t])).values()];
        if (unique.length === 0) unattributedComebacks += 1;
        for (const t of unique) row(t).comebacks += 1;
      }
    }
  }

  // ── Clocked hours from Time Tracking, by clock-in date ──
  for (const te of input.timeEntries) {
    const name = (te.technician_name ?? '').trim();
    if (!name || !te.clock_out || !inPeriod(te.clock_in, start, end)) continue;
    const hrs = (Date.parse(te.clock_out) - Date.parse(te.clock_in as string)) / 3_600_000;
    if (!Number.isFinite(hrs) || hrs <= 0 || hrs > MAX_SHIFT_HOURS) continue;
    row(name).clockedHours += hrs;
    totals.clockedHours += hrs;
  }

  const out: StaffRow[] = [...rows.values()]
    .filter(r => r.completed > 0 || r.clockedHours > 0 || r.comebacks > 0 || r.openNow > 0)
    .map(({ daysSum, daysCount, ...r }) => ({
      ...r,
      efficiency: r.clockedHours > 0 ? r.billedHours / r.clockedHours : null,
      avgDaysToFinish: daysCount > 0 ? daysSum / daysCount : null,
      jobs: r.jobs.sort((a, b) => Date.parse(b.closedDate) - Date.parse(a.closedDate)),
    }))
    .sort((a, b) =>
      (a.name === UNASSIGNED ? 1 : 0) - (b.name === UNASSIGNED ? 1 : 0)
      || b.completed - a.completed
      || b.billedHours - a.billedHours
      || a.name.localeCompare(b.name));

  return { rows: out, totals, completedWithoutHours, unattributedComebacks };
}
