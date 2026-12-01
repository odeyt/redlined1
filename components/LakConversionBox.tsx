'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  combinedLakTotal, formatLak, lakEquivalent, lakRateCurrencies, lakRatePlaceholder,
  readLakRate, roundDailyRate, writeLakRate, type LakGroup,
} from '@/lib/lakConversion';
import { getExchangeRate } from '@/lib/fx';

/**
 * One LAK rate per source currency, persisted per browser (see lib/lakConversion).
 * `rateFor('USD')` reads d1_lak_usd_rate; `rateFor('THB')` reads d1_lak_thb_rate.
 *
 * Pass `dailyFor` (e.g. ['USD', 'THB']) to also look up today's market rate
 * for those currencies (lib/fx). `effectiveRateFor` then falls back to it when
 * this browser has no saved rate, so a LAK total shows without anyone typing.
 * A rate staff type always wins. Without `dailyFor` nothing is fetched.
 */
export function useLakRates(dailyFor: string[] = []) {
  const [rates, setRates] = useState<Record<string, number>>({});
  const [daily, setDaily] = useState<Record<string, number>>({});
  const rateFor = useCallback(
    (currency: string) => rates[currency] ?? readLakRate(currency),
    [rates],
  );
  const updateRate = useCallback((currency: string, v: number) => {
    setRates(prev => ({ ...prev, [currency]: v }));
    writeLakRate(currency, v);
  }, []);

  const dailyKey = dailyFor.join(',');
  useEffect(() => {
    if (!dailyKey) return;
    let cancelled = false;
    for (const cur of dailyKey.split(',')) {
      // Fire-and-forget: offline or a failed lookup just means "type a rate".
      getExchangeRate(cur, 'LAK')
        .then(r => {
          const rate = roundDailyRate(r);
          if (!cancelled && rate > 0) setDaily(prev => (prev[cur] === rate ? prev : { ...prev, [cur]: rate }));
        })
        .catch(() => { /* no daily rate */ });
    }
    return () => { cancelled = true; };
  }, [dailyKey]);

  const dailyRateFor = useCallback((currency: string) => daily[currency] ?? 0, [daily]);
  const effectiveRateFor = useCallback(
    (currency: string) => rateFor(currency) || dailyRateFor(currency),
    [rateFor, dailyRateFor],
  );
  return { rateFor, updateRate, dailyRateFor, effectiveRateFor };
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

const lakNumber = (n: number) => new Intl.NumberFormat('lo-LA', { maximumFractionDigits: 2 }).format(n);

/**
 * Staff-screen "Total in LAK" for a whole estimate, whatever its currencies.
 * One rate input per non-LAK currency on it (saved per browser; empty means
 * today's market rate is used), then every group added up in Kip.
 */
export function LakTotalBox({ groups, rateFor, dailyRateFor, onRateChange }: {
  groups: LakGroup[];
  /** The rate staff saved in this browser (0 = none). */
  rateFor: (currency: string) => number;
  /** Today's market rate (0 = unknown). */
  dailyRateFor: (currency: string) => number;
  onRateChange: (currency: string, v: number) => void;
}) {
  const currencies = lakRateCurrencies(groups);
  const effective = (c: string) => rateFor(c) || dailyRateFor(c);
  const { total, missing } = combinedLakTotal(groups, effective);
  return (
    <div data-testid="lak-total-box" style={{ marginTop: 10, padding: '10px 12px', background: 'rgba(255,193,7,0.08)', border: '1px solid rgba(255,193,7,0.25)', borderRadius: 8 }}>
      {currencies.map(cur => {
        const saved = rateFor(cur);
        const today = dailyRateFor(cur);
        return (
          <div key={cur} style={{ marginBottom: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>LAK Rate (1 {cur} =)</span>
              <input
                type="number"
                min={0}
                step="any"
                aria-label={`LAK rate for 1 ${cur}`}
                value={saved || ''}
                onChange={e => onRateChange(cur, Number(e.target.value))}
                placeholder={today > 0 ? String(today) : lakRatePlaceholder(cur)}
                style={{ width: 110, padding: '3px 7px', borderRadius: 5, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, fontWeight: 600 }}
              />
              <span style={{ fontSize: 11, color: 'var(--muted)' }}>LAK</span>
            </div>
            {!saved && today > 0 && (
              <div data-testid="lak-daily-note" style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>
                Using today&apos;s rate {lakNumber(today)} — type a rate to override
              </div>
            )}
          </div>
        );
      })}
      {total !== null ? (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <span style={{ fontSize: 12, color: '#ffc107', fontWeight: 600 }}>≈ Total in LAK</span>
          <span data-testid="lak-total" style={{ fontSize: 16, fontWeight: 800, color: '#ffc107' }}>{formatLak(total)}</span>
        </div>
      ) : (
        <div data-testid="lak-total-missing" style={{ fontSize: 12, color: 'var(--muted)' }}>
          Enter the {missing.join(' / ')} rate to see the total in LAK
        </div>
      )}
    </div>
  );
}

/** "1 USD = 22,574.12 LAK · 1 THB = 690 LAK" — the rates behind a LAK total. */
export function lakRatesLabel(groups: LakGroup[], rateFor: (currency: string) => number): string {
  return lakRateCurrencies(groups).map(c => `1 ${c} = ${lakNumber(rateFor(c))} LAK`).join(' · ');
}
