/**
 * Saves a technician's review.
 *
 * The items jsonb update is the checklist the tech confirmed (explanation,
 * status, estimate link). The review columns are what the customer report
 * checks. If those columns are not on the database yet, the items still
 * save and the report stays unreviewed, so AI text is not shown to the customer.
 */
import { isMissingColumnError } from './shareLink';
import { cleanEstimateLink } from './estimatePrice';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LooseDb = { from(table: string): any };

export interface ReviewWrite {
  ok: boolean;
  reason?: 'migration_required' | 'write_failed';
  itemsSaved: boolean;
}

export function cleanItemsForStorage(items: unknown): Record<string, unknown>[] | null {
  if (!Array.isArray(items) || items.length > 400) return null;
  return items.map(item => {
    if (!item || typeof item !== 'object') return { id: '', category: '', name: '', status: 'N/A', notes: '', photoUrl: '' };
    return cleanEstimateLink(item as Record<string, unknown>);
  });
}

export async function saveInspectionReview(
  db: LooseDb,
  args: { id: string; shopId: string; items: Record<string, unknown>[]; reviewedAt: string; reviewedBy: string },
): Promise<ReviewWrite> {
  const full = await db.from('inspections').update({
    items: args.items,
    ai_reviewed_at: args.reviewedAt,
    ai_reviewed_by: args.reviewedBy,
  }).eq('id', args.id).eq('shop_id', args.shopId);
  if (!full.error) return { ok: true, itemsSaved: true };
  const missing = isMissingColumnError(full.error, 'ai_reviewed_at') || isMissingColumnError(full.error, 'ai_reviewed_by');
  if (!missing) return { ok: false, reason: 'write_failed', itemsSaved: false };
  const itemsOnly = await db.from('inspections').update({ items: args.items }).eq('id', args.id).eq('shop_id', args.shopId);
  return { ok: false, reason: 'migration_required', itemsSaved: !itemsOnly.error };
}
