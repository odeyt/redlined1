/**
 * @jest-environment jsdom
 */

/**
 * The LAK rate box, RENDERED — label, placeholder, equivalent and the
 * per-currency rate that survives a remount (the "reload" case).
 */
import { render, screen, fireEvent } from '@testing-library/react';
import { LakConversionBox, useLakRates } from '../LakConversionBox';

function Harness({ currency, total }: { currency: string; total: number }) {
  const { rateFor, updateRate } = useLakRates();
  return (
    <LakConversionBox
      currency={currency}
      rate={rateFor(currency)}
      onRateChange={v => updateRate(currency, v)}
      total={total}
    />
  );
}

const lak = (n: number) => `${new Intl.NumberFormat('lo-LA').format(n)} LAK`;

beforeEach(() => window.localStorage.clear());

describe('LakConversionBox', () => {
  it('THB is unchanged: the saved 690 converts the total', () => {
    window.localStorage.setItem('d1_lak_thb_rate', '690');
    render(<Harness currency="THB" total={12_345.5} />);
    expect(screen.getByText('LAK Rate (1 THB =)')).toBeTruthy();
    expect(screen.getByTestId('lak-equivalent').textContent).toBe(lak(Math.round(12_345.5 * 690)));
  });

  it('USD: labels the box with USD and converts the exact total', () => {
    render(<Harness currency="USD" total={738.08} />);
    expect(screen.getByText('LAK Rate (1 USD =)')).toBeTruthy();
    const input = screen.getByLabelText('LAK rate for 1 USD') as HTMLInputElement;
    expect(input.placeholder).toBe('e.g. 22574');
    fireEvent.change(input, { target: { value: '22574.2' } });
    expect(screen.getByTestId('lak-equivalent').textContent).toBe(lak(16_661_566));
    expect(window.localStorage.getItem('d1_lak_usd_rate')).toBe('22574.2');
  });

  it('the USD rate survives a reload, and THB keeps its own 690', () => {
    window.localStorage.setItem('d1_lak_thb_rate', '690');
    window.localStorage.setItem('d1_lak_usd_rate', '22574.2');
    const usd = render(<Harness currency="USD" total={738.08} />);
    expect((screen.getByLabelText('LAK rate for 1 USD') as HTMLInputElement).value).toBe('22574.2');
    usd.unmount();
    render(<Harness currency="THB" total={1000} />);
    expect((screen.getByLabelText('LAK rate for 1 THB') as HTMLInputElement).value).toBe('690');
  });

  it('rate 0 / cleared: input shown, no equivalent', () => {
    window.localStorage.setItem('d1_lak_usd_rate', '22574.2');
    render(<Harness currency="USD" total={738.08} />);
    fireEvent.change(screen.getByLabelText('LAK rate for 1 USD'), { target: { value: '' } });
    expect(screen.queryByTestId('lak-equivalent')).toBeNull();
    expect((screen.getByLabelText('LAK rate for 1 USD') as HTMLInputElement).value).toBe('');
  });

  it('no saved rate: no equivalent (never a default of 1)', () => {
    render(<Harness currency="USD" total={738.08} />);
    expect(screen.queryByTestId('lak-equivalent')).toBeNull();
  });
});
