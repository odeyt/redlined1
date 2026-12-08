/**
 * @jest-environment jsdom
 */

/** Reports → Staff Production, RENDERED against mocked tables. */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { StaffProductionReport } from '../StaffProductionReport';

const TABLES: Record<string, unknown[]> = {
  repair_orders: [
    { id: '1', ro_number: 'RO-00120', job_card_id: null, technician: 'Yoeun, Beck', status: 'Complete',
      labor_hours: 4, labor_rate: 150, parts_total: 0, parts: [], currency: 'LAK',
      opened_date: '2026-12-01T02:00:00Z', closed_date: '2026-12-04T02:00:00Z', concern: 'Leak', notes: '',
      customer_name: 'CAMRY WHITE #1110', vehicle: 'TOYOTA CAMRY' },
    { id: '2', ro_number: 'RO-00121', job_card_id: null, technician: 'Beck', status: 'Complete',
      labor_hours: 0, labor_rate: 150, parts_total: 0, parts: [], currency: 'LAK',
      opened_date: '2026-12-02T02:00:00Z', closed_date: '2026-12-04T02:00:00Z', concern: 'Coolant', notes: '',
      customer_name: 'FENGON #6565', vehicle: 'FENGON' },
    { id: '3', ro_number: 'RO-00122', job_card_id: null, technician: 'Wally', status: 'Pending Parts',
      labor_hours: 0, labor_rate: 150, parts_total: 0, parts: [], currency: 'LAK',
      opened_date: '2026-12-07T02:00:00Z', closed_date: null, concern: 'Alignment', notes: '',
      customer_name: 'LAND ROVER #6666', vehicle: '2013 LAND ROVER' },
  ],
  job_cards: [],
  closed_jobs: [],
  time_entries: [
    { technician_name: 'Beck', clock_in: '2026-12-03T01:00:00Z', clock_out: '2026-12-03T05:00:00Z' },
  ],
};

function query(table: string) {
  const result = Promise.resolve({ data: TABLES[table] ?? [], error: null });
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'in', 'gte', 'lt']) q[m] = () => q;
  q.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => result.then(res, rej);
  return q;
}

jest.mock('@/lib/supabase', () => ({ supabase: { from: (t: string) => query(t) } }));
jest.mock('@/lib/shopStore', () => ({ getReportShopIds: (id: string) => [id] }));
jest.mock('@/components/Panel', () => ({
  Panel: ({ title, children }: { title: string; children: React.ReactNode }) => <section><h2>{title}</h2>{children}</section>,
}));

describe('StaffProductionReport', () => {
  it('shows each technician with completed ROs, shared hours and open work', async () => {
    render(<StaffProductionReport shopId="shop" month={12} year={2026} shopName="D1 Imports" />);
    await waitFor(() => expect(screen.getByText('Staff Production')).toBeTruthy());

    const beck = screen.getByText(/▸ Beck/).closest('tr')!;
    // Beck: RO-00120 (shared with Yoeun, 4 h ÷ 2) + RO-00121 (0 h) = 2 done, 2.0 billed, 4.0 clocked → 50%.
    expect(beck.textContent).toContain('2');
    expect(beck.textContent).toContain('2.0 h');
    expect(beck.textContent).toContain('4.0 h');
    expect(beck.textContent).toContain('50%');

    const wally = screen.getByText(/▸ Wally/).closest('tr')!;
    expect(wally.lastElementChild?.textContent).toBe('1'); // open now

    expect(screen.getByText(/1 of 2 completed ROs in December 2026 has no labour hours/)).toBeTruthy();
  });

  it('expands a technician to list their repair orders', async () => {
    render(<StaffProductionReport shopId="shop" month={12} year={2026} shopName="D1 Imports" />);
    await waitFor(() => expect(screen.getByText(/▸ Yoeun/)).toBeTruthy());
    fireEvent.click(screen.getByText(/▸ Yoeun/));
    expect(screen.getByText('RO-00120')).toBeTruthy();
    expect(screen.getByText(/shared ÷2/)).toBeTruthy();
  });
});
