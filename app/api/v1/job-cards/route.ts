/**
 * GET  /api/v1/job-cards: one page of open (default) or closed job cards.
 * POST /api/v1/job-cards: open a job card, Booked (Idempotency-Key required).
 *
 * POST takes a customer and a vehicle by id, both checked to belong to this
 * shop, and what the customer said is wrong. Status cannot be set. There is no
 * endpoint that edits, closes or deletes a job card. Behind api_v1_shop_ops.
 */
import { z } from 'zod';
import { withApi, apiSuccess, type ApiContext } from '@/lib/api/handler';
import { createJobCardDomain } from '@/lib/domain/jobCards';
import { CUSTOMER_ID, pageMeta } from '@/lib/api/documents';
import { parseJobCardQuery, presentJobCard } from '@/lib/api/shopOpsQuery';
import { onceForIdempotencyKey, readBody, resolveParty } from '@/lib/api/writes';

const createBody = z.object({
  customer_id: z.string().regex(CUSTOMER_ID, 'Must be a customer id, such as C-1789703178771.'),
  vehicle_id: z.string().uuid(),
  concern: z.string().trim().min(1).max(2000),
  service_type: z.string().trim().min(1).max(200).default('General Service'),
  technicians: z.array(z.string().trim().min(1).max(100)).max(10).default([]),
}).strict();

export const GET = withApi(
  { scopes: ['job_cards:read'], flag: 'api_v1_shop_ops' },
  async (ctx: ApiContext) => {
    const q = parseJobCardQuery(new URL(ctx.request.url));
    const { rows, total } = await createJobCardDomain({ db: ctx.db, context: ctx.domain }).listPage(q);
    return apiSuccess(rows.map(presentJobCard), ctx.requestId, pageMeta(q, total));
  },
);

export const POST = withApi(
  { scopes: ['job_cards:write'], requiresWriteShop: true, flag: 'api_v1_shop_ops' },
  async (ctx: ApiContext) => {
    const body = await readBody(ctx.request, createBody);

    const result = await onceForIdempotencyKey(ctx, 'POST /api/v1/job-cards', body, async () => {
      const party = await resolveParty(ctx, body.customer_id, body.vehicle_id);
      const created = await createJobCardDomain({ db: ctx.db, context: ctx.domain }).create({
        customerName: party.customerName,
        vehicle: party.vehicle ?? '',
        serviceType: body.service_type,
        technicians: body.technicians,
        concern: body.concern,
      });
      return { status: 201, body: presentJobCard(created) };
    });

    return apiSuccess(result.body, ctx.requestId, result.replay ? { idempotent_replay: true } : undefined, result.status);
  },
);
