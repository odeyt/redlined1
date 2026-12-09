/**
 * The price on a checklist line.
 *
 * A technician points at one estimate line. The amount is that line's
 * qty × rate, in that line's currency (or the estimate's). Nothing in here
 * reads a price off an AI draft or off a number the browser sent.
 */

export interface EstimateLink {
  estimateId: string;
  lineIndex: number;
  description: string;
  estimateNumber?: string;
}

export interface CustomerPrice {
  description: string;
  amount: number;
  currency: string;
}

export function readEstimateLink(item: Record<string, unknown>): EstimateLink | null {
  const raw = item.estimateLink;
  if (!raw || typeof raw !== 'object') return null;
  const link = raw as Record<string, unknown>;
  if (typeof link.estimateId !== 'string' || !link.estimateId.trim()) return null;
  if (typeof link.lineIndex !== 'number' || !Number.isInteger(link.lineIndex) || link.lineIndex < 0) return null;
  if (typeof link.description !== 'string') return null;
  return {
    estimateId: link.estimateId,
    lineIndex: link.lineIndex,
    description: link.description,
    estimateNumber: typeof link.estimateNumber === 'string' ? link.estimateNumber : undefined,
  };
}

/**
 * Drop any amount the client attached. The link is an id and a line index.
 * The description is kept so a later reorder of the estimate does not show
 * a different line's price.
 */
export function cleanEstimateLink(item: Record<string, unknown>): Record<string, unknown> {
  const next = { ...item };
  delete next.price;
  delete next.amount;
  delete next.currency;
  const link = readEstimateLink(item);
  if (link) next.estimateLink = link;
  else delete next.estimateLink;
  return next;
}

export function priceFromEstimateLine(
  estimate: { currency?: string | null; lines?: unknown },
  link: EstimateLink,
): CustomerPrice | null {
  if (!Array.isArray(estimate.lines)) return null;
  const line = estimate.lines[link.lineIndex] as Record<string, unknown> | undefined;
  if (!line || typeof line !== 'object') return null;
  const description = typeof line.description === 'string' ? line.description : '';
  if (description.trim() !== link.description.trim()) return null;
  const qty = typeof line.qty === 'number' ? line.qty : Number(line.qty);
  const rate = typeof line.rate === 'number' ? line.rate : Number(line.rate);
  if (!Number.isFinite(qty) || !Number.isFinite(rate)) return null;
  const lineCurrency = typeof line.currency === 'string' ? line.currency.trim() : '';
  const estimateCurrency = typeof estimate.currency === 'string' ? estimate.currency.trim() : '';
  const currency = (lineCurrency || estimateCurrency || 'USD').toUpperCase();
  const amount = Math.round(qty * rate * 100) / 100;
  return { description, amount, currency };
}

export function formatInspectionPrice(amount: number, currency: string): string {
  const cur = (currency || 'USD').toUpperCase();
  const n = amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${cur} ${n}`;
}
