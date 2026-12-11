/**
 * GET /api/v1/repair-orders: one page of repair orders, newest first.
 *
 * Filters: status (or "active" for anything unfinished), customer_id,
 * opened_since, closed_since. Read only: no endpoint writes one. Costs, labor
 * rate and pay are never returned. Behind api_v1_shop_ops.
 */
import { withApi, apiSuccess, type ApiContext } from '@/lib/api/handler';
import { createRepairOrderDomain } from '@/lib/domain/repairOrders';
import { pageMeta } from '@/lib/api/documents';
import { parseRepairOrderQuery, presentRepairOrder } from '@/lib/api/shopOpsQuery';

export const GET = withApi(
  { scopes: ['repair_orders:read'], flag: 'api_v1_shop_ops' },
  async (ctx: ApiContext) => {
    const q = parseRepairOrderQuery(new URL(ctx.request.url));
    const { rows, total } = await createRepairOrderDomain({ db: ctx.db, context: ctx.domain }).listPage(q);
    return apiSuccess(rows.map(presentRepairOrder), ctx.requestId, pageMeta(q, total));
  },
);
