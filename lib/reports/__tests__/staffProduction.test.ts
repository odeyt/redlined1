import { buildStaffProduction, splitTechnicians, UNASSIGNED, type SpRepairOrder } from '../staffProduction';

const START = new Date('2026-12-01T00:00:00Z');
const END = new Date('2027-01-01T00:00:00Z');

let n = 0;
function ro(p: Partial<SpRepairOrder>): SpRepairOrder {
  n += 1;
  return {
    id: `id-${n}`, ro_number: `RO-${String(n).padStart(5, '0')}`, job_card_id: null, technician: 'Beck',
    status: 'Complete', labor_hours: 0, labor_rate: 0, parts_total: 0, currency: 'THB',
    opened_date: '2026-12-01T00:00:00Z', closed_date: '2026-12-03T00:00:00Z',
    concern: '', notes: '', customer_name: 'C', vehicle: 'V', ...p,
  };
}
const build = (ros: SpRepairOrder[], extra: Partial<Parameters<typeof buildStaffProduction>[0]> = {}) =>
  buildStaffProduction({ ros, jobCards: [], timeEntries: [], start: START, end: END, ...extra });
const byName = (r: ReturnType<typeof build>, name: string) => r.rows.find(x => x.name.toLowerCase() === name.toLowerCase());

describe('splitTechnicians', () => {
  it('splits on commas and semicolons and trims', () => {
    expect(splitTechnicians(' Beck, Popeye;Yoeun ')).toEqual(['Beck', 'Popeye', 'Yoeun']);
    expect(splitTechnicians(null)).toEqual([]);
  });
});

describe('buildStaffProduction', () => {
  it('counts ROs completed in the period by closed date, not ones outside it', () => {
    const r = build([
      ro({ closed_date: '2026-12-10T00:00:00Z' }),
      ro({ closed_date: '2026-11-30T23:00:00Z' }),
      ro({ closed_date: '2027-01-01T00:00:00Z' }),
    ]);
    expect(byName(r, 'Beck')?.completed).toBe(1);
    expect(r.totals.completed).toBe(1);
  });

  it('gives a shared job to each tech and splits hours and money equally', () => {
    const r = build([ro({ technician: 'Beck, Popeye', labor_hours: 4, labor_rate: 100, parts_total: 200, currency: 'THB' })]);
    for (const t of ['Beck', 'Popeye']) {
      const row = byName(r, t)!;
      expect(row.completed).toBe(1);
      expect(row.billedHours).toBe(2);
      expect(row.labor).toEqual({ THB: 200 });
      expect(row.parts).toEqual({ THB: 100 });
      expect(row.jobs[0].sharedWith).toBe(2);
    }
    expect(r.totals).toMatchObject({ completed: 1, billedHours: 4, labor: { THB: 400 }, parts: { THB: 200 } });
  });

  it('keeps money per currency', () => {
    const r = build([
      ro({ labor_hours: 1, labor_rate: 50, currency: 'USD' }),
      ro({ labor_hours: 1, labor_rate: 1000, currency: 'THB' }),
    ]);
    expect(byName(r, 'Beck')!.labor).toEqual({ USD: 50, THB: 1000 });
  });

  it('matches names case-insensitively across ROs and time entries', () => {
    const r = build([ro({ technician: 'BECK', labor_hours: 6 })], {
      timeEntries: [{ technician_name: 'beck', clock_in: '2026-12-02T01:00:00Z', clock_out: '2026-12-02T09:00:00Z' }],
    });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].clockedHours).toBe(8);
    expect(r.rows[0].efficiency).toBeCloseTo(0.75);
  });

  it('ignores open, overlong and out-of-period clock entries', () => {
    const r = build([], {
      timeEntries: [
        { technician_name: 'Beck', clock_in: '2026-12-02T01:00:00Z', clock_out: null },
        { technician_name: 'Beck', clock_in: '2026-12-02T01:00:00Z', clock_out: '2026-12-04T01:00:00Z' },
        { technician_name: 'Beck', clock_in: '2026-11-02T01:00:00Z', clock_out: '2026-11-02T05:00:00Z' },
      ],
    });
    expect(r.rows).toHaveLength(0);
  });

  it('falls back to the job card technicians when the RO names none', () => {
    const r = build([ro({ technician: '', job_card_id: 'JC-1' })], {
      jobCards: [{ id: 'JC-1', technicians: ['Yoeun'], notes: '' }],
    });
    expect(byName(r, 'Yoeun')?.completed).toBe(1);
  });

  it('lists completed jobs with no technician as Unassigned, last', () => {
    const r = build([ro({ technician: '' }), ro({ technician: 'Beck' })]);
    expect(r.rows.map(x => x.name)).toEqual(['Beck', UNASSIGNED]);
  });

  it('skips void ROs and counts open ROs as open now', () => {
    const r = build([
      ro({ status: 'Void' }),
      ro({ status: 'In Progress', closed_date: null }),
      ro({ status: 'Pending Parts', closed_date: null, technician: 'Beck, Wally' }),
    ]);
    expect(byName(r, 'Beck')).toMatchObject({ completed: 0, openNow: 2 });
    expect(byName(r, 'Wally')?.openNow).toBe(1);
    expect(r.totals.openNow).toBe(2);
  });

  it('averages days to finish from opened to closed', () => {
    const r = build([
      ro({ opened_date: '2026-12-01T00:00:00Z', closed_date: '2026-12-03T00:00:00Z' }),
      ro({ opened_date: '2026-12-01T00:00:00Z', closed_date: '2026-12-05T00:00:00Z' }),
    ]);
    expect(byName(r, 'Beck')!.avgDaysToFinish).toBe(3);
  });

  it('flags completed ROs with no labour hours recorded', () => {
    const r = build([ro({ labor_hours: 0 }), ro({ labor_hours: 2 })]);
    expect(r.completedWithoutHours).toBe(1);
  });

  describe('comebacks', () => {
    it('charges a return job to the original RO technicians', () => {
      const orig = ro({ ro_number: 'RO-00098', technician: 'Popeye, Yoeun', closed_date: '2026-10-30T00:00:00Z' });
      const back = ro({ technician: 'Beck', status: 'Open', closed_date: null, opened_date: '2026-12-04T00:00:00Z',
        concern: '↩ RETURN JOB — Original: RO-00098. Original issue: coolant leak' });
      const r = build([orig, back]);
      expect(byName(r, 'Popeye')?.comebacks).toBe(1);
      expect(byName(r, 'Yoeun')?.comebacks).toBe(1);
      expect(byName(r, 'Beck')?.comebacks).toBe(0);
      expect(r.totals.comebacks).toBe(1);
    });

    it('finds the original through a job card id, via its RO or the job card', () => {
      const origRo = ro({ job_card_id: 'JC-1796', technician: 'Wally', closed_date: '2026-11-01T00:00:00Z' });
      const back = ro({ job_card_id: 'JC-2000', status: 'Open', closed_date: null, opened_date: '2026-12-04T00:00:00Z', concern: 'Engine' });
      const r = build([origRo, back], {
        jobCards: [{ id: 'JC-2000', technicians: ['Beck'], notes: '↩ RETURN JOB — Original: JC-1796 closed 11/1/2026' }],
      });
      expect(byName(r, 'Wally')?.comebacks).toBe(1);
    });

    it('counts a return job with no identifiable original as unattributed', () => {
      const r = build([ro({ status: 'Open', closed_date: null, opened_date: '2026-12-04T00:00:00Z', concern: '↩ RETURN JOB — Toyota Hilux' })]);
      expect(r.totals.comebacks).toBe(1);
      expect(r.unattributedComebacks).toBe(1);
    });

    it('only counts return jobs opened in the period', () => {
      const r = build([ro({ status: 'Open', closed_date: null, opened_date: '2026-11-04T00:00:00Z', concern: 'RETURN JOB — Original: RO-00001' })]);
      expect(r.totals.comebacks).toBe(0);
    });
  });
});

describe('parts pricing', () => {
  it('prices parts from the parts lines when present, as the RO screen does', () => {
    const r = buildStaffProduction({
      ros: [{ ...ro({}), parts_total: 999, parts: [{ qty: 2, unitCost: 50 }] }],
      jobCards: [], timeEntries: [], start: START, end: END,
    });
    expect(r.totals.parts).toEqual({ THB: 100 });
  });
});
