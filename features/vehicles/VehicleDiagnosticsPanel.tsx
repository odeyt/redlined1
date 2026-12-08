'use client';

/**
 * Read-only diagnostics panel on the vehicle detail screen.
 *
 * Shows OBD-II scans pushed from the shop's local scanner (the standalone
 * ELM327 app) via the Machine API. Nothing here reads a car directly — the
 * server has no serial link — and nothing here is AI. It simply displays stored
 * scan history for one vehicle.
 *
 * It is additive and isolated: the whole panel is rendered only when the
 * `vehicle_diagnostics` flag is on (guarded by the caller), fetches on mount,
 * and never throws — a read error or an un-migrated database just shows the
 * empty state, so the vehicle screen is never affected.
 */
import { useEffect, useState } from 'react';
import { fetchDiagnosticScans, type DiagnosticScanRecord } from '@/services/diagnosticScanService';

/** Honest label for where a scan's data came from. Simulated is never hidden. */
function sourceLabel(source: string): { text: string; sim: boolean } {
  switch (source) {
    case 'elm327-usb': return { text: 'ELM327 · USB', sim: false };
    case 'elm327-bluetooth': return { text: 'ELM327 · Bluetooth', sim: false };
    case 'elm327-wifi': return { text: 'ELM327 · Wi-Fi', sim: false };
    case 'simulator': return { text: 'Simulator', sim: true };
    case 'manual': return { text: 'Manual entry', sim: false };
    default: return { text: 'Unknown source', sim: false };
  }
}

/** Reserved status colours — always shown with an icon and a word, never colour alone. */
function faultBadge(count: number): { bg: string; color: string; border: string; icon: string; label: string } {
  if (count <= 0) return { bg: '#dcfce7', color: '#166534', border: '#bbf7d0', icon: '✓', label: 'No fault codes' };
  if (count <= 2) return { bg: '#fef9c3', color: '#854d0e', border: '#fde68a', icon: '▲', label: `${count} fault code${count === 1 ? '' : 's'}` };
  return { bg: '#fee2e2', color: '#991b1b', border: '#fecaca', icon: '■', label: `${count} fault codes` };
}

function when(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString();
}

const card: React.CSSProperties = {
  border: '1px solid var(--line)', borderRadius: 12, background: 'var(--surface, #fff)', overflow: 'hidden',
};
const label: React.CSSProperties = { fontSize: 11, color: 'var(--muted)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.4 };

export function VehicleDiagnosticsPanel({ vehicleId }: { vehicleId: string }) {
  const [scans, setScans] = useState<DiagnosticScanRecord[] | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const rows = await fetchDiagnosticScans(vehicleId);
      if (live) setScans(rows);
    })();
    return () => { live = false; };
  }, [vehicleId]);

  const latest = scans && scans.length ? scans[0] : null;

  return (
    <section style={card} aria-label="Vehicle diagnostics">
      <header style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
        <span style={{ fontSize: 16 }} aria-hidden>🔧</span>
        <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700 }}>Diagnostics</h3>
        <span style={{ ...label, marginLeft: 'auto' }}>OBD-II scans</span>
      </header>

      {scans === null ? (
        <div style={{ padding: 16, color: 'var(--muted)', fontSize: 13 }}>Loading scans…</div>
      ) : !latest ? (
        <div style={{ padding: 16, color: 'var(--muted)', fontSize: 13, lineHeight: 1.6 }}>
          No scans recorded yet.
          <div style={{ fontSize: 12, marginTop: 4 }}>
            Scans pushed from the shop&rsquo;s OBD-II scanner will appear here.
          </div>
        </div>
      ) : (
        <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Latest scan summary */}
          {(() => {
            const b = faultBadge(latest.dtcCount);
            const src = sourceLabel(latest.source);
            return (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: b.bg, color: b.color, border: `1px solid ${b.border}`, borderRadius: 20, padding: '4px 12px', fontSize: 12, fontWeight: 700 }}>
                  <span aria-hidden>{b.icon}</span>{b.label}
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: src.sim ? '#fef9c3' : 'var(--surface-soft)', color: src.sim ? '#854d0e' : 'var(--muted)', border: `1px solid ${src.sim ? '#fde68a' : 'var(--line)'}`, borderRadius: 20, padding: '4px 12px', fontSize: 12, fontWeight: 600 }}>
                  {src.sim ? '◐ ' : ''}{src.text}
                </span>
                <span style={{ fontSize: 12, color: 'var(--muted)', marginLeft: 'auto' }}>{when(latest.scannedAt ?? latest.createdAt)}</span>
              </div>
            );
          })()}

          {/* Facts */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 12 }}>
            <div><div style={label}>Battery</div><div style={{ fontVariantNumeric: 'tabular-nums', fontSize: 14, fontWeight: 600 }}>{latest.batteryVoltage == null ? '—' : `${latest.batteryVoltage.toFixed(1)} V`}</div></div>
            <div><div style={label}>Protocol</div><div style={{ fontSize: 14, fontWeight: 600 }}>{latest.protocol || '—'}</div></div>
            <div><div style={label}>VIN</div><div style={{ fontSize: 13, fontWeight: 600, fontFamily: 'monospace' }}>{latest.vin || '—'}</div></div>
          </div>

          {/* Fault codes */}
          {latest.dtcs.length > 0 && (
            <div>
              <div style={{ ...label, marginBottom: 6 }}>Fault codes</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {latest.dtcs.map((d, i) => (
                  <div key={`${d.code}-${i}`} style={{ display: 'flex', alignItems: 'baseline', gap: 10, padding: '6px 10px', background: 'var(--surface-soft)', border: '1px solid var(--line)', borderRadius: 8 }}>
                    <code style={{ fontSize: 13, fontWeight: 700 }}>{d.code}</code>
                    {d.status && <span style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 600 }}>{d.status}</span>}
                    <span style={{ fontSize: 12, color: 'var(--muted)' }}>{d.description || ''}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {latest.notes && (
            <div>
              <div style={{ ...label, marginBottom: 4 }}>Notes</div>
              <div style={{ fontSize: 13, whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{latest.notes}</div>
            </div>
          )}

          {/* Earlier scans */}
          {scans.length > 1 && (
            <div>
              <div style={{ ...label, marginBottom: 6 }}>Earlier scans ({scans.length - 1})</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {scans.slice(1).map(s => {
                  const b = faultBadge(s.dtcCount);
                  return (
                    <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, color: 'var(--muted)' }}>
                      <span style={{ color: b.color, fontWeight: 700 }} aria-hidden>{b.icon}</span>
                      <span style={{ fontVariantNumeric: 'tabular-nums' }}>{b.label}</span>
                      <span style={{ marginLeft: 'auto' }}>{when(s.scannedAt ?? s.createdAt)}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
