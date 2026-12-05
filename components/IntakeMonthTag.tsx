'use client';

import { intakeMonthStyle, type IntakeMonthStyle } from '@/lib/intakeMonth';

/** Small pill in the intake-month colour: "DEC". Renders nothing without a date. */
export function IntakeMonthTag({ date }: { date: string | null | undefined }) {
  const s = intakeMonthStyle(date);
  if (!s) return null;
  return <Pill s={s} />;
}

function Pill({ s }: { s: IntakeMonthStyle }) {
  return (
    <span
      title={`Vehicle intake: ${s.title}`}
      style={{
        display: 'inline-block', fontSize: 10, fontWeight: 800, letterSpacing: '0.04em',
        padding: '1px 7px', borderRadius: 10, whiteSpace: 'nowrap',
        color: s.color, background: s.background, border: `1px solid ${s.color}`,
      }}
    >
      {s.label}
    </span>
  );
}

/** Key for the colours shown in a list: one pill per intake month present. */
export function IntakeMonthLegend({ months }: { months: IntakeMonthStyle[] }) {
  if (months.length === 0) return null;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 11, color: 'var(--muted)' }}>
      <span>Intake month:</span>
      {months.map(s => <Pill key={s.key} s={s} />)}
    </div>
  );
}
