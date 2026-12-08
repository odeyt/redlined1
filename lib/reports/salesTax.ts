/**
 * Monthly sales-tax report. Pure: invoice rows in, report out.
 *
 * Which invoices: status Paid, dated by `paid_date` — the app has no separate
 * "closed" state. Never by `created_at`.
 *
 * Money follows lib/domain/invoiceMath, so the report agrees with the invoice
 * the customer was given: one tax rate per invoice, applied after discount and
 * shop supplies, to the lines in the invoice's own currency (or to the single
 * foreign currency when there are no base-currency lines). Lines in any other
 * currency carry no calculated tax and are reported on their own row. Amounts
 * are never added across currencies.
 */
import { calculateTotals, getEffectiveTotal, mapInvoiceRow, type InvoiceLine } from '../domain/invoiceMath';
import { asLineType, type LineType } from '../domain/lineType';

export interface Amounts {
  parts: number;
  labor: number;
  other: number;
  unclassified: number;
  /** The discount actually applied, as a positive number. */
  discount: number;
  shopSupplies: number;
  tax: number;
  total: number;
}

export const AMOUNT_KEYS = [
  'parts', 'labor', 'other', 'unclassified', 'discount', 'shopSupplies', 'tax', 'total',
] as const satisfies readonly (keyof Amounts)[];

export interface SalesTaxRow extends Amounts {
  invoiceNumber: string;
  customer: string;
  /** yyyy-mm-dd, the day it was paid. */
  closedDate: string;
  currency: string;
  /** Lines in a second currency: the app calculates no tax on them. */
  untaxedCurrency: boolean;
}

export interface UnclassifiedLine {
  /** Position in the invoice's stored lines. */
  index: number;
  line: InvoiceLine;
  currency: string;
}

export interface SalesTaxReport {
  rows: SalesTaxRow[];
  invoiceCount: number;
  summaries: (Amounts & { currency: string; invoiceCount: number })[];
  /** Invoices with money on lines nobody has classified. */
  toClassify: { invoiceNumber: string; customer: string; lines: UnclassifiedLine[] }[];
  /** Invoices with no stored tax rate, where the app assumes one. */
  assumedTaxRate: string[];
}

const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * The calendar day a stored paid_date falls on, in the viewer's time zone.
 * A date with no time is that day; parsing it would shift it back a day west
 * of Greenwich.
 */
export function closedDay(value: string | null | undefined): string {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** `month` is yyyy-mm. */
export function currentMonth(now = new Date()): string {
  return closedDay(now.toISOString()).slice(0, 7);
}

/**
 * A range for the database query, wider than the month by two days each side so
 * no time zone can drop an invoice. buildSalesTaxReport does the exact cut.
 */
export function queryRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number);
  return {
    from: new Date(Date.UTC(y, m - 1, -1)).toISOString(),
    to: new Date(Date.UTC(y, m, 3)).toISOString(),
  };
}

function blank(): Amounts {
  return { parts: 0, labor: 0, other: 0, unclassified: 0, discount: 0, shopSupplies: 0, tax: 0, total: 0 };
}

const lineAmount = (l: InvoiceLine) => (Number(l.qty) || 0) * (Number(l.rate) || 0);

export function buildSalesTaxReport(
  dbRows: readonly Record<string, unknown>[],
  month: string,
): SalesTaxReport {
  const report: SalesTaxReport = {
    rows: [], invoiceCount: 0, summaries: [], toClassify: [], assumedTaxRate: [],
  };

  for (const raw of dbRows) {
    if (raw.status !== 'Paid') continue;
    const day = closedDay(raw.paid_date as string | null);
    if (day.slice(0, 7) !== month) continue;

    const inv = mapInvoiceRow(raw);
    report.invoiceCount += 1;
    if (raw.tax_rate == null) report.assumedTaxRate.push(inv.invoiceNumber);

    // Line totals per currency, split by type.
    const split = new Map<string, Amounts>();
    const untagged: UnclassifiedLine[] = [];
    inv.lines.forEach((line, index) => {
      const currency = line.currency || inv.currency;
      const amounts = split.get(currency) ?? blank();
      const type = asLineType(line.type);
      amounts[type ?? 'unclassified'] += lineAmount(line);
      split.set(currency, amounts);
      if (!type && lineAmount(line) !== 0) untagged.push({ index, line, currency });
    });
    if (untagged.length > 0) {
      report.toClassify.push({ invoiceNumber: inv.invoiceNumber, customer: inv.customerName, lines: untagged });
    }

    // The currency the invoice's tax and total are calculated in.
    const effective = getEffectiveTotal(inv);
    const gross = calculateTotals(inv).byCurrency[effective.currency] ?? 0;
    const afterDiscount = Math.max(gross - inv.discount, 0);
    const taxable = afterDiscount + inv.shopSupplies;
    if (!split.has(effective.currency)) split.set(effective.currency, blank());

    for (const [currency, amounts] of split) {
      const taxed = currency === effective.currency;
      const lineSum = amounts.parts + amounts.labor + amounts.other + amounts.unclassified;
      if (!taxed && lineSum === 0) continue;
      report.rows.push({
        invoiceNumber: inv.invoiceNumber,
        customer: inv.customerName,
        closedDate: day,
        currency,
        untaxedCurrency: !taxed,
        parts: round(amounts.parts),
        labor: round(amounts.labor),
        other: round(amounts.other),
        unclassified: round(amounts.unclassified),
        discount: taxed ? round(gross - afterDiscount) : 0,
        shopSupplies: taxed ? round(inv.shopSupplies) : 0,
        tax: taxed ? round(effective.amount - taxable) : 0,
        total: round(taxed ? effective.amount : lineSum),
      });
    }
  }

  report.rows.sort((a, b) =>
    a.closedDate.localeCompare(b.closedDate)
    || a.invoiceNumber.localeCompare(b.invoiceNumber)
    || a.currency.localeCompare(b.currency));
  report.toClassify.sort((a, b) => a.invoiceNumber.localeCompare(b.invoiceNumber));

  // Summed from the rounded rows, so the summary is exactly what the rows add to.
  for (const currency of [...new Set(report.rows.map(r => r.currency))].sort()) {
    const rows = report.rows.filter(r => r.currency === currency);
    const sum = blank();
    for (const key of AMOUNT_KEYS) sum[key] = round(rows.reduce((t, r) => t + r[key], 0));
    report.summaries.push({ ...sum, currency, invoiceCount: rows.length });
  }
  return report;
}

/**
 * The stored lines with one line's type set and nothing else touched. Null when
 * the line at that position is no longer the one the user was looking at.
 */
export function withLineType(
  lines: readonly InvoiceLine[],
  index: number,
  expected: InvoiceLine,
  type: LineType,
): InvoiceLine[] | null {
  const current = lines[index];
  if (
    !current
    || current.description !== expected.description
    || current.qty !== expected.qty
    || current.rate !== expected.rate
  ) return null;
  return lines.map((l, i) => (i === index ? { ...l, type } : l));
}

/** A customer name beginning "=" must not become a spreadsheet formula. */
function csvText(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function csvLine(cells: readonly (string | number)[]): string {
  return cells
    .map(c => `"${(typeof c === 'number' ? c.toFixed(2) : csvText(c)).replace(/"/g, '""')}"`)
    .join(',');
}

const CSV_AMOUNT_HEADERS = [
  'Parts', 'Labor', 'Other', 'Unclassified', 'Discount', 'Shop supplies', 'Tax charged', 'Total',
];

export function salesTaxCsv(report: SalesTaxReport, month: string, shopName: string): string {
  const lines = [
    csvLine(['Sales tax report', shopName, month]),
    '',
    csvLine(['Invoice', 'Customer', 'Closed (paid) date', 'Currency', ...CSV_AMOUNT_HEADERS, 'Note']),
    ...report.rows.map(r => csvLine([
      r.invoiceNumber, r.customer, r.closedDate, r.currency,
      ...AMOUNT_KEYS.map(k => r[k]),
      r.untaxedCurrency ? 'Second currency: no tax calculated' : '',
    ])),
    '',
    csvLine(['Summary']),
    csvLine(['Total invoices closed', String(report.invoiceCount)]),
    csvLine(['Currency', 'Invoices', ...CSV_AMOUNT_HEADERS]),
    ...report.summaries.map(s => csvLine([s.currency, String(s.invoiceCount), ...AMOUNT_KEYS.map(k => s[k])])),
  ];
  return lines.join('\r\n');
}
