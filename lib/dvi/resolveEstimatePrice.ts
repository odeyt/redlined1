/**
 * Loads the estimate a technician linked and turns it into the price the
 * customer report shows. Server-side. Fails closed: a missing estimate, a
 * shop mismatch, or a line that has moved is no price, not a guessed one.
 */
import { priceFromEstimateLine, readEstimateLink, type CustomerPrice } from './estimatePrice';
import { toCustomerItem, type CustomerInspectionItem } from './customerView';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LooseDb = { from(table: string): any };

async function sameShopOrMirror(db: LooseDb, inspectionShopId: string, estimateShopId: string): Promise<boolean> {
  if (!inspectionShopId || !estimateShopId) return false;
  if (inspectionShopId === estimateShopId) return true;
  const ab = await db.from('shop_mirrors').select('shop_id').eq('shop_id', inspectionShopId).eq('mirror_shop_id', estimateShopId).maybeSingle();
  const ba = await db.from('shop_mirrors').select('shop_id').eq('shop_id', estimateShopId).eq('mirror_shop_id', inspectionShopId).maybeSingle();
  return Boolean(ab?.data && ba?.data);
}

export async function resolveCustomerItems(
  db: LooseDb,
  inspectionShopId: string,
  items: Array<Record<string, unknown>>,
  reviewed: boolean,
): Promise<CustomerInspectionItem[]> {
  const cache = new Map<string, Record<string, unknown> | null>();
  const out: CustomerInspectionItem[] = [];
  for (const item of items) {
    let price: CustomerPrice | null = null;
    const link = readEstimateLink(item);
    if (link) {
      let estimate = cache.get(link.estimateId);
      if (estimate === undefined) {
        const res = await db
          .from('estimates')
          .select('id, shop_id, currency, lines, estimate_number')
          .eq('id', link.estimateId)
          .maybeSingle();
        estimate = !res?.error && res?.data ? res.data as Record<string, unknown> : null;
        cache.set(link.estimateId, estimate);
      }
      if (estimate && await sameShopOrMirror(db, inspectionShopId, String(estimate.shop_id ?? ''))) {
        price = priceFromEstimateLine(
          { currency: estimate.currency as string | null, lines: estimate.lines },
          link,
        );
      }
    }
    out.push(toCustomerItem(item, reviewed, price));
  }
  return out;
}
