/**
 * @jest-environment jsdom
 */

/**
 * "Total in LAK" box, RENDERED — today's rate fills in when nothing is saved,
 * a typed rate wins, mixed currencies add up, and an offline lookup just asks
 * for a rate.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { LakTotalBox, useLakRates } from '../LakConversionBox';
import { lakRateCurrencies, type LakGroup } from '@/lib/lakConversion';
import { getExchangeRate } from '@/lib/fx';

jest.mock('@/lib/fx', () => ({ getExchangeRate: jest.fn() }));
const mockRate = getExchangeRate as jest.MockedFunction<typeof getExchangeRate>;

function Harness({ groups }: { groups: LakGroup[] }) {
  const { rateFor, updateRate, dailyRateFor } = useLakRates(lakRateCurrencies(groups));
  return <LakTotalBox groups={groups} rateFor={rateFor} dailyRateFor={dailyRateFor} onRateChange={updateRate} />;
}

const lak = (n: number) => `${new Intl.NumberFormat('lo-LA').format(n)} LAK`;

beforeEach(() => {
  window.localStorage.clear();
  mockRate.mockReset();
});

describe('LakTotalBox', () => {
  it('uses today\'s rate when no rate is saved', async () => {
    mockRate.mockResolvedValue(22574.123);
    render(<Harness groups={[{ currency: 'USD', total: 100 }]} />);
    await waitFor(() => expect(screen.getByTestId('lak-total').textContent).toBe(lak(2_257_412)));
    expect(screen.getByTestId('lak-daily-note').textContent).toContain('today');
    expect(mockRate).toHaveBeenCalledWith('USD', 'LAK');
  });

  it('a typed rate wins over today\'s rate and is saved', async () => {
    mockRate.mockResolvedValue(21000);
    render(<Harness groups={[{ currency: 'USD', total: 100 }]} />);
    await waitFor(() => expect(screen.getByTestId('lak-total').textContent).toBe(lak(2_100_000)));
    fireEvent.change(screen.getByLabelText('LAK rate for 1 USD'), { target: { value: '22574.2' } });
    expect(screen.getByTestId('lak-total').textContent).toBe(lak(2_257_420));
    expect(window.localStorage.getItem('d1_lak_usd_rate')).toBe('22574.2');
    expect(screen.queryByTestId('lak-daily-note')).toBeNull();
  });

  it('adds THB + USD + LAK lines into one Kip total', async () => {
    window.localStorage.setItem('d1_lak_thb_rate', '690');
    mockRate.mockImplementation(async (from) => (from === 'USD' ? 22000 : 650));
    render(<Harness groups={[
      { currency: 'THB', total: 1000 },
      { currency: 'USD', total: 10 },
      { currency: 'LAK', total: 5000 },
    ]} />);
    // THB uses the saved 690 (not today's 650); USD uses today's 22000.
    await waitFor(() => expect(screen.getByTestId('lak-total').textContent).toBe(lak(690_000 + 220_000 + 5000)));
  });

  it('offline: no daily rate → asks for the rate, shows no total', async () => {
    mockRate.mockResolvedValue(null);
    render(<Harness groups={[{ currency: 'USD', total: 100 }]} />);
    await waitFor(() => expect(mockRate).toHaveBeenCalled());
    expect(screen.queryByTestId('lak-total')).toBeNull();
    expect(screen.getByTestId('lak-total-missing').textContent).toContain('USD');
  });

  it('a failed lookup (rejected promise) does not break the box', async () => {
    mockRate.mockRejectedValue(new Error('network'));
    window.localStorage.setItem('d1_lak_usd_rate', '22574.2');
    render(<Harness groups={[{ currency: 'USD', total: 1 }]} />);
    expect(screen.getByTestId('lak-total').textContent).toBe(lak(22_574));
  });
});
