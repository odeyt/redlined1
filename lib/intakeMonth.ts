/**
 * Intake-month colour coding.
 *
 * Every vehicle gets the colour of the month it came into the shop, so staff
 * can see at a glance which cars have been sitting since last month or longer.
 * The palette is fixed per calendar month (not "age relative to today"), so a
 * given month always reads the same colour on every screen: October red,
 * November orange, December green, as the owner marked them up.
 *
 * Behind the `intake_month_colors` flag (default OFF). Pure: no I/O.
 */

export interface IntakeMonthStyle {
  /** 0–11, JavaScript month index. */
  month: number;
  year: number;
  /** Solid colour: stripe, tag text and border. */
  color: string;
  /** Translucent fill for the tag. */
  background: string;
  /** Short label: "DEC", or "DEC '25" when not the current year. */
  label: string;
  /** Long label for tooltips and the legend: "December 2026". */
  title: string;
  /** Sort / group key: "2026-12". */
  key: string;
}

const MONTH_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** One distinct colour per calendar month. Readable on light and dark surfaces. */
export const INTAKE_MONTH_COLORS: readonly string[] = [
  '#2563eb', // Jan — blue
  '#7c3aed', // Feb — purple
  '#db2777', // Mar — pink
  '#0d9488', // Apr — teal
  '#65a30d', // May — lime
  '#0891b2', // Jun — cyan
  '#ca8a04', // Jul — gold
  '#92400e', // Aug — brown
  '#4f46e5', // Sep — indigo
  '#dc2626', // Oct — red
  '#ea580c', // Nov — orange
  '#16a34a', // Dec — green
];

function hexToRgba(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/**
 * The colour for the month a date falls in (local time, the shop's clock),
 * or null when the date is missing or unreadable.
 */
export function intakeMonthStyle(iso: string | null | undefined, now: Date = new Date()): IntakeMonthStyle | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const month = d.getMonth();
  const year = d.getFullYear();
  const color = INTAKE_MONTH_COLORS[month];
  const short = MONTH_SHORT[month];
  return {
    month,
    year,
    color,
    background: hexToRgba(color, 0.12),
    label: year === now.getFullYear() ? short : `${short} '${String(year).slice(-2)}`,
    title: `${MONTH_LONG[month]} ${year}`,
    key: `${year}-${String(month + 1).padStart(2, '0')}`,
  };
}

/** The distinct intake months in a list, newest first — for a legend. */
export function intakeMonthsIn(dates: Array<string | null | undefined>, now: Date = new Date()): IntakeMonthStyle[] {
  const byKey = new Map<string, IntakeMonthStyle>();
  for (const iso of dates) {
    const s = intakeMonthStyle(iso, now);
    if (s && !byKey.has(s.key)) byKey.set(s.key, s);
  }
  return [...byKey.values()].sort((a, b) => b.key.localeCompare(a.key));
}

/** Inset left stripe in the intake-month colour (box-shadow, so it never fights a border). */
export function intakeStripe(iso: string | null | undefined, width = 5): string | undefined {
  const s = intakeMonthStyle(iso);
  return s ? `inset ${width}px 0 0 ${s.color}` : undefined;
}
