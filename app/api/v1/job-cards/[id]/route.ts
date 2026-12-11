/**
 * GET /api/v1/job-cards/:id: one job card, open or closed.
 *
 * Another shop's job card is 404. Behind api_v1_shop_ops.
 */
import { withApi, apiSuccess, type ApiContext } from '@/lib/api/handler';
import { ApiError } from '@/lib/api/errors';
import { createJobCardDomain } from '@/lib/domain/jobCards';
import { presentJobCard } from '@/lib/api/shopOpsQuery';

export const GET = withApi(
  { scopes: ['job_cards:read'], flag: 'api_v1_shop_ops' },
  async (ctx: ApiContext) => {
    const id = new URL(ctx.request.url).pathname.split('/').filter(Boolean).pop() ?? '';
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new ApiError('NOT_FOUND');
    const card = await createJobCardDomain({ db: ctx.db, context: ctx.domain }).get(id);
    if (!card) throw new ApiError('NOT_FOUND');
    return apiSuccess(presentJobCard(card), ctx.requestId);
  },
);
