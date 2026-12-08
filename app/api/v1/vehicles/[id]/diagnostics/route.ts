/**
 * GET  /api/v1/vehicles/:id/diagnostics  — a vehicle's scan history
 * POST /api/v1/vehicles/:id/diagnostics  — record a finished scan
 *
 * Both are gated by the `vehicle_diagnostics` flag: while it is off they return
 * 404, the same as a route that does not exist, so an integration cannot tell a
 * disabled feature from a missing one.
 *
 * This is the "store & show scans" shape. A shop's local OBD-II scanner reads
 * the car over its own serial link and POSTs the finished scan here; the server
 * never opens a serial port itself (it cannot — Vercel serverless has no access
 * to a shop's COM port). The staff vehicle screen reads the stored history
 * under RLS; this route is only the ingest + a read-back for the scanner.
 *
 * A vehicle in another tenant returns 404, matching the rest of the vehicles
 * slice: 403 would confirm the id is real.
 */
import { z } from 'zod';
import { withApi, apiSuccess, type ApiContext } from '@/lib/api/handler';
import { ApiError } from '@/lib/api/errors';
import {
  createDiagnosticsDomain, DiagnosticError, DIAGNOSTIC_SOURCES, type DomainDiagnosticScan,
} from '@/lib/domain/diagnostics';
import { reserveIdempotency, completeReservation, releaseReservation, hashRequest } from '@/lib/api/idempotency';

const ENDPOINT = 'POST /api/v1/vehicles/:id/diagnostics';

const dtc = z.object({
  code: z.string().trim().min(1).max(16),
  status: z.string().trim().max(24).optional(),
  description: z.string().trim().max(300).optional(),
}).strict();

const reading = z.object({
  pid: z.string().trim().max(16).optional(),
  label: z.string().trim().max(80).optional(),
  value: z.union([z.string().max(80), z.number(), z.null()]).optional(),
  unit: z.string().trim().max(24).optional(),
  dataSource: z.string().trim().max(32).optional(),
}).strict();

/**
 * `.strict()` rejects unknown fields, so shop_id, vehicle_id, id or an audit
 * column cannot be smuggled in: tenancy comes from the key and the vehicle id
 * comes from the URL, never from the body.
 */
const createBody = z.object({
  source: z.enum(DIAGNOSTIC_SOURCES).optional(),
  vin: z.string().trim().max(32).default(''),
  protocol: z.string().trim().max(40).default(''),
  batteryVoltage: z.number().nonnegative().max(100).nullable().optional(),
  dtcs: z.array(dtc).max(500).default([]),
  liveSnapshot: z.array(reading).max(200).default([]),
  notes: z.string().trim().max(2000).default(''),
  scannedAt: z.string().datetime().nullable().optional(),
}).strict();

/** The public shape of a stored scan. */
function present(scan: DomainDiagnosticScan) {
  return {
    id: scan.id,
    vehicle_id: scan.vehicleId,
    source: scan.source,
    vin: scan.vin,
    protocol: scan.protocol,
    battery_voltage: scan.batteryVoltage,
    dtc_count: scan.dtcCount,
    dtcs: scan.dtcs,
    live_snapshot: scan.liveSnapshot,
    notes: scan.notes,
    scanned_at: scan.scannedAt,
    created_at: scan.createdAt,
  };
}

function toApiError(err: unknown): ApiError {
  if (err instanceof DiagnosticError) {
    if (err.reason === 'VEHICLE_NOT_FOUND') return new ApiError('NOT_FOUND', { reason: err.message });
    return new ApiError('VALIDATION_FAILED', { reason: err.message });
  }
  throw err;
}

/** The vehicle id is the segment before the trailing `diagnostics`. */
function vehicleIdFrom(request: Request): string {
  const parts = new URL(request.url).pathname.split('/').filter(Boolean);
  const i = parts.lastIndexOf('diagnostics');
  return i > 0 ? parts[i - 1] : '';
}

export const GET = withApi(
  { scopes: ['diagnostics:read'], flag: 'vehicle_diagnostics' },
  async (ctx: ApiContext) => {
    const id = vehicleIdFrom(ctx.request);
    if (!id) throw new ApiError('NOT_FOUND');

    const url = new URL(ctx.request.url);
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit') ?? 50) || 50, 1), 200);

    const diagnostics = createDiagnosticsDomain({ db: ctx.db, context: ctx.domain });
    let scans: DomainDiagnosticScan[];
    try {
      scans = await diagnostics.listForVehicle(id, limit);
    } catch (err) {
      throw toApiError(err);
    }
    return apiSuccess(scans.map(present), ctx.requestId, { total: scans.length });
  },
);

export const POST = withApi(
  { scopes: ['diagnostics:write'], requiresWriteShop: true, flag: 'vehicle_diagnostics' },
  async (ctx: ApiContext) => {
    const id = vehicleIdFrom(ctx.request);
    if (!id) throw new ApiError('NOT_FOUND');

    let raw: unknown;
    try {
      raw = await ctx.request.json();
    } catch {
      throw new ApiError('VALIDATION_FAILED', { reason: 'Body is not valid JSON.' });
    }

    const parsed = createBody.safeParse(raw);
    if (!parsed.success) {
      throw new ApiError('VALIDATION_FAILED', {
        issues: parsed.error.issues.map(i => ({ path: i.path.join('.'), message: i.message })),
      });
    }

    const idempotencyKey = ctx.request.headers.get('idempotency-key');
    const requestHash = hashRequest({ id, ...parsed.data });

    // Reserve BEFORE recording, so concurrent retries of the same push store
    // one scan rather than three.
    if (idempotencyKey) {
      const reservation = await reserveIdempotency(ctx.db, ctx.principal.keyId, ENDPOINT, idempotencyKey, requestHash);
      if (reservation.mode === 'replay') {
        return apiSuccess(reservation.body, ctx.requestId, { idempotent_replay: true }, reservation.statusCode);
      }
    }

    const diagnostics = createDiagnosticsDomain({ db: ctx.db, context: ctx.domain });

    let created: DomainDiagnosticScan;
    try {
      created = await diagnostics.record(id, parsed.data);
    } catch (err) {
      if (idempotencyKey) {
        await releaseReservation(ctx.db, ctx.principal.keyId, ENDPOINT, idempotencyKey);
      }
      throw toApiError(err);
    }

    const body = present(created);
    if (idempotencyKey) {
      await completeReservation(ctx.db, ctx.principal.keyId, ENDPOINT, idempotencyKey, 201, body);
    }
    return apiSuccess(body, ctx.requestId, undefined, 201);
  },
);
