/**
 * What a customer is allowed to see on one checklist line.
 *
 * The stored item may also carry a voice path, a transcript, and an AI draft.
 * Those stay on the shop side. The explanation is the text a technician
 * accepted, and it is included only after the inspection is marked reviewed.
 * Price is attached by the caller from a real estimate line, never copied
 * off the item.
 */

export interface CustomerPrice {
  description: string;
  amount: number;
  currency: string;
}

export interface CustomerInspectionItem {
  id: string;
  category: string;
  name: string;
  status: string;
  notes: string;
  photoUrl: string;
  explanation?: string;
  price?: CustomerPrice;
}

export function isReportReviewed(row: { ai_reviewed_at?: unknown } | null | undefined): boolean {
  return typeof row?.ai_reviewed_at === 'string' && row.ai_reviewed_at.trim().length > 0;
}

export function toCustomerItem(
  item: Record<string, unknown>,
  reviewed: boolean,
  price: CustomerPrice | null,
): CustomerInspectionItem {
  const explanation = reviewed && typeof item.explanation === 'string' ? item.explanation.trim() : '';
  const out: CustomerInspectionItem = {
    id: typeof item.id === 'string' ? item.id : '',
    category: typeof item.category === 'string' ? item.category : '',
    name: typeof item.name === 'string' ? item.name : '',
    status: typeof item.status === 'string' ? item.status : '',
    notes: typeof item.notes === 'string' ? item.notes : '',
    photoUrl: typeof item.photoUrl === 'string' ? item.photoUrl : '',
  };
  if (explanation) out.explanation = explanation;
  if (price) out.price = price;
  return out;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
