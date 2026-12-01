import {
  formatLak, lakEquivalent, lakRatePlaceholder, lakRateStorageKey,
  readLakRate, sanitizeLakRate, showsLakConversion, writeLakRate,
} from '../lakConversion';

function memoryStorage(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed));
  return {
    data,
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => { data.set(k, v); },
  };
}

describe('per-currency rate keys', () => {
  it('keeps the original THB key exactly as it was', () => {
    expect(lakRateStorageKey('THB')).toBe('d1_lak_thb_rate');
  });

  it('adds a USD key and follows d1_lak_<code>_rate in general', () => {
    expect(lakRateStorageKey('USD')).toBe('d1_lak_usd_rate');
    expect(lakRateStorageKey('eur')).toBe('d1_lak_eur_rate');
  });

  it('reads the 690 shops already saved under the THB key', () => {
    const s = memoryStorage({ d1_lak_thb_rate: '690' });
    expect(readLakRate('THB', s)).toBe(690);
  });

  it('keeps THB and USD rates apart', () => {
    const s = memoryStorage({ d1_lak_thb_rate: '690' });
    writeLakRate('USD', 22574.2, s);
    expect(readLakRate('USD', s)).toBe(22574.2);
    expect(readLakRate('THB', s)).toBe(690);
    expect(s.data.get('d1_lak_usd_rate')).toBe('22574.2');
  });

  it('treats no saved rate as 0, never 1', () => {
    const s = memoryStorage();
    expect(readLakRate('USD', s)).toBe(0);
    expect(readLakRate('THB', s)).toBe(0);
  });

  it('treats junk, negative and cleared values as 0', () => {
    expect(readLakRate('USD', memoryStorage({ d1_lak_usd_rate: 'abc' }))).toBe(0);
    expect(readLakRate('USD', memoryStorage({ d1_lak_usd_rate: '-5' }))).toBe(0);
    expect(readLakRate('USD', memoryStorage({ d1_lak_usd_rate: '0' }))).toBe(0);
    expect(sanitizeLakRate(NaN)).toBe(0);
    expect(sanitizeLakRate(Infinity)).toBe(0);
  });

  it('is 0 without storage (server render / disabled storage)', () => {
    expect(readLakRate('THB', null)).toBe(0);
    expect(() => writeLakRate('THB', 690, null)).not.toThrow();
  });

  it('never stores a rate for LAK itself', () => {
    const s = memoryStorage();
    writeLakRate('LAK', 1, s);
    expect(s.data.size).toBe(0);
  });
});

describe('which currencies get the box', () => {
  it('shows for every non-LAK currency', () => {
    expect(showsLakConversion('THB')).toBe(true);
    expect(showsLakConversion('USD')).toBe(true);
    expect(showsLakConversion('EUR')).toBe(true);
  });

  it('never shows for LAK records', () => {
    expect(showsLakConversion('LAK')).toBe(false);
    expect(showsLakConversion('lak')).toBe(false);
  });

  it('never shows for a blank currency', () => {
    expect(showsLakConversion('')).toBe(false);
    expect(showsLakConversion(null)).toBe(false);
    expect(showsLakConversion(undefined)).toBe(false);
  });
});

describe('the equivalent', () => {
  it('THB: round(total × 690) — unchanged from the THB-only box', () => {
    expect(lakEquivalent(12_345.5, 690)).toBe(Math.round(12_345.5 * 690));
  });

  it('USD: converts the exact stored total (cents included), not a rounded one', () => {
    // EST-0053-shaped figures, used here only as arithmetic.
    expect(lakEquivalent(738.08, 22574.2)).toBe(16_661_566);
    expect(lakEquivalent(738.08, 22574.2)).not.toBe(lakEquivalent(740, 22574.2));
  });

  it('no rate → no equivalent', () => {
    expect(lakEquivalent(738.08, 0)).toBeNull();
    expect(lakEquivalent(738.08, -1)).toBeNull();
    expect(lakEquivalent(NaN, 690)).toBeNull();
  });

  it('formats with lo-LA grouping and a LAK suffix, as before', () => {
    expect(formatLak(16_661_566)).toBe(`${new Intl.NumberFormat('lo-LA').format(16_661_566)} LAK`);
  });
});

describe('placeholders', () => {
  it('hints a realistic rate per currency', () => {
    expect(lakRatePlaceholder('THB')).toBe('e.g. 690');
    expect(lakRatePlaceholder('USD')).toBe('e.g. 22574');
    expect(lakRatePlaceholder('EUR')).toBe('rate');
  });
});
