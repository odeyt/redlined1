/**
 * GET /api/v1/payments: one page of the payment ledger, newest first.
 *
 * Filter: paid_since. A reversal is its own entry with a negative amount, so
 * adding the amounts in one currency gives the net. Read only: no endpoint
 * records or reverses a payment. Behind api_v1_shop_ops.
 */
import { withApi, apiSuccess, type ApiContext } from '@/lib/api/handler';
import { createPaymentDomain } from '@/lib/domain/payments';
import { pageMeta } from '@/lib/api/documents';
import { parsePaymentQuery, presentPayment } from '@/lib/api/shopOpsQuery';

export const GET = withApi(
  { scopes: ['payments:read'], flag: 'api_v1_shop_ops' },
  async (ctx: ApiContext) => {
    const q = parsePaymentQuery(new URL(ctx.request.url));
    const { rows, total } = await createPaymentDomain({ db: ctx.db, context: ctx.domain }).listPage(q);
    return apiSuccess(rows.map(presentPayment), ctx.requestId, pageMeta(q, total));
  },
);
