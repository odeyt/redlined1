'use client';

import { useCallback, useState } from 'react';
import {
  formatLak, lakEquivalent, lakRatePlaceholder, readLakRate, writeLakRate,
} from '@/lib/lakConversion';

/**
 * One LAK rate per source currency, persisted per browser (see lib/lakConversion).
 * `rateFor('USD')` reads d1_lak_usd_rate; `rateFor('THB')` reads d1_lak_thb_rate.
 */
export function useLakRates() {
  const [rates, setRates] = useState<Record<string, number>>({});
  const rateFor = useCallback(
    (currency: string) => rates[currency] ?? readLakRate(currency),
    [rates],
  );
  const updateRate = useCallback((currency: string, v: number) => {
    setRates(prev => ({ ...prev, [currency]: v }));
    writeLakRate(currency, v);
  }, []);
  return { rateFor, updateRate };
}

/**
 * Staff-screen rate box: "LAK Rate (1 USD =) [_____] LAK" and, once a rate is
 * entered, "≈ LAK Equivalent 16,661,566 LAK". Converts only the `total` given —
 * callers pass the main currency's grand total.
 */
export function LakConversionBox({ currency, rate, onRateChange, total }: {
  currency: string;
  rate: number;
  onRateChange: (v: number) => void;
  total: number;
}) {
  const equivalent = lakEquivalent(total, rate);
  return (
    <div data-testid="lak-conversion-box" style={{ marginTop: 10, padding: '10px 12px', background: 'rgba(255,193,7,0.08)', border: '1px solid rgba(255,193,7,0.25)', borderRadius: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <span style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>LAK Rate (1 {currency} =)</span>
        <input
          type="number"
          min={0}
          step="any"
          aria-label={`LAK rate for 1 ${currency}`}
          value={rate || ''}
          onChange={e => onRateChange(Number(e.target.value))}
          placeholder={lakRatePlaceholder(currency)}
          style={{ width: 110, padding: '3px 7px', borderRadius: 5, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, fontWeight: 600 }}
        />
        <span style={{ fontSize: 11, color: 'var(--muted)' }}>LAK</span>
      </div>
      {equivalent !== null && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <span style={{ fontSize: 12, color: '#ffc107', fontWeight: 600 }}>≈ LAK Equivalent</span>
          <span data-testid="lak-equivalent" style={{ fontSize: 16, fontWeight: 800, color: '#ffc107' }}>
            {formatLak(equivalent)}
          </span>
        </div>
      )}
    </div>
  );
}
