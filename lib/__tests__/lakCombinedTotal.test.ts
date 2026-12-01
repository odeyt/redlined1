/**
 * "Total in LAK" for a whole estimate: every currency group added up in Kip.
 */
import { combinedLakTotal, lakRateCurrencies, needsLakTotal, roundDailyRate } from '../lakConversion';

const rates: Record<string, number> = { USD: 22574.2, THB: 690 };
const rateFor = (c: string) => rates[c] ?? 0;

describe('combinedLakTotal', () => {
  it('converts a single USD estimate', () => {
    expect(combinedLakTotal([{ currency: 'USD', total: 738.08 }], rateFor))
      .toEqual({ total: 16_661_566, missing: [] });
  });

  it('adds THB + USD + LAK groups, each at its own rate, LAK as-is', () => {
    const r = combinedLakTotal([
      { currency: 'USD', total: 100 },   // 2,257,420
      { currency: 'THB', total: 1000 },  //   690,000
      { currency: 'LAK', total: 50_000 },
    ], rateFor);
    expect(r).toEqual({ total: 2_257_420 + 690_000 + 50_000, missing: [] });
  });

  it('a LAK-only estimate is its own total', () => {
    expect(combinedLakTotal([{ currency: 'LAK', total: 1_200_000 }], rateFor).total).toBe(1_200_000);
  });

  it('a missing rate gives no total (never a partial sum, never rate 1)', () => {
    const r = combinedLakTotal([
      { currency: 'USD', total: 100 },
      { currency: 'EUR', total: 10 },
      { currency: 'EUR', total: 5 },
    ], rateFor);
    expect(r).toEqual({ total: null, missing: ['EUR'] });
  });

  it('is case-insensitive and treats a blank currency as missing', () => {
    expect(combinedLakTotal([{ currency: 'usd', total: 1 }], rateFor).total).toBe(22_574);
    expect(combinedLakTotal([{ currency: '', total: 1 }], rateFor).total).toBeNull();
  });

  it('no groups → no total', () => {
    expect(combinedLakTotal([], rateFor).total).toBeNull();
  });
});

describe('helpers', () => {
  it('needsLakTotal is false only when everything is already LAK', () => {
    expect(needsLakTotal([{ currency: 'LAK', total: 1 }])).toBe(false);
    expect(needsLakTotal([{ currency: 'LAK', total: 1 }, { currency: 'THB', total: 1 }])).toBe(true);
  });

  it('lakRateCurrencies lists each non-LAK currency once', () => {
    expect(lakRateCurrencies([
      { currency: 'USD', total: 1 }, { currency: 'LAK', total: 1 }, { currency: 'thb', total: 1 }, { currency: 'USD', total: 2 },
    ])).toEqual(['USD', 'THB']);
  });

  it('roundDailyRate keeps 2 decimals and rejects junk', () => {
    expect(roundDailyRate(22574.123456)).toBe(22574.12);
    expect(roundDailyRate(null)).toBe(0);
    expect(roundDailyRate(-5)).toBe(0);
    expect(roundDailyRate(NaN)).toBe(0);
  });
});
