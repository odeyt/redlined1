/**
 * Vehicle diagnostic scans, callable from anywhere.
 *
 * A shop's local OBD-II scanner finishes a scan and pushes the finished result
 * here through the Machine API. This owns the rules for storing one and for
 * reading a vehicle's scan history back. There is deliberately no live link:
 * the server never opens a serial port (it cannot — Vercel serverless has no
 * access to a shop's COM port), so a scan only ever arrives as a pushed record.
 *
 * ## Tenancy
 *
 * Reads span `context.shopIds` — a two-location owner sees both. A scan is
 * stored against the vehicle's OWN shop, which is first verified to be one the
 * caller may reach. Neither shop is taken from caller input.
 *
 * ## No fabrication
 *
 * Every value here is whatever the device reported, tagged with its source.
 * This layer does not invent, infer or "complete" a reading. A scanner that
 * could not read a value sends nothing for it, and nothing is what is stored.
 */
import type { DomainDeps } from './db';
import { writeAuditEvent, AUDIT } from './audit';
import { requireCapability } from './context';
import { normalizeVin, vinProblem } from './vehicles';

/** A single decoded trouble code as the device reported it. */
export interface DiagnosticDtc {
  code: string;
  status?: string;
  description?: string;
}

/** A single live reading captured at scan time, tagged with its source. */
export interface DiagnosticReading {
  pid?: string;
  label?: string;
  value?: string | number | null;
  unit?: string;
  dataSource?: string;
}

export interface DomainDiagnosticScan {
  id: string;
  shopId: string;
  vehicleId: string;
  source: string;
  vin: string;
  protocol: string;
  batteryVoltage: number | null;
  dtcCount: number;
  dtcs: DiagnosticDtc[];
  liveSnapshot: DiagnosticReading[];
  notes: string;
  scannedAt: string | null;
  createdAt: string;
}

export interface DiagnosticScanInput {
  source?: string;
  vin?: string;
  protocol?: string;
  batteryVoltage?: number | null;
  dtcs?: DiagnosticDtc[];
  liveSnapshot?: DiagnosticReading[];
  notes?: string;
  scannedAt?: string | null;
}

/** The sources the scanner is allowed to claim. Mirrors the SQL CHECK. */
export const DIAGNOSTIC_SOURCES = [
  'elm327-usb', 'elm327-bluetooth', 'elm327-wifi', 'simulator', 'manual', 'unknown',
] as const;
export type DiagnosticSource = typeof DIAGNOSTIC_SOURCES[number];

export class DiagnosticError extends Error {
  readonly reason: 'VEHICLE_NOT_FOUND' | 'VIN_INVALID' | 'INVALID';
  constructor(reason: 'VEHICLE_NOT_FOUND' | 'VIN_INVALID' | 'INVALID', message: string) {
    super(message);
    this.name = 'DiagnosticError';
    this.reason = reason;
  }
}

function normalizeSource(source: string | undefined): DiagnosticSource {
  const s = (source ?? '').trim().toLowerCase();
  return (DIAGNOSTIC_SOURCES as readonly string[]).includes(s) ? (s as DiagnosticSource) : 'unknown';
}

/**
 * An array field, defended against a caller sending something that is not one.
 * A scan with a malformed `dtcs` should be refused, not silently stored as `[]`
 * or allowed to crash a later reader.
 */
function asArray<T>(value: unknown, field: string): T[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new DiagnosticError('INVALID', `${field} must be an array.`);
  return value as T[];
}

function mapRow(row: Record<string, unknown>): DomainDiagnosticScan {
  const s = (v: unknown) => (v == null ? '' : String(v));
  const num = (v: unknown) => (v == null || v === '' ? null : Number(v));
  return {
    id: s(row.id),
    shopId: s(row.shop_id),
    vehicleId: s(row.vehicle_id),
    source: s(row.source),
    vin: s(row.vin),
    protocol: s(row.protocol),
    batteryVoltage: num(row.battery_voltage),
    dtcCount: Number(row.dtc_count ?? 0),
    dtcs: Array.isArray(row.dtcs) ? (row.dtcs as DiagnosticDtc[]) : [],
    liveSnapshot: Array.isArray(row.live_snapshot) ? (row.live_snapshot as DiagnosticReading[]) : [],
    notes: s(row.notes),
    scannedAt: row.scanned_at ? s(row.scanned_at) : null,
    createdAt: s(row.created_at),
  };
}

/** What an audit row keeps: which vehicle, how many faults, where it came from. */
function auditView(scan: DomainDiagnosticScan): Record<string, unknown> {
  return {
    vehicleId: scan.vehicleId,
    source: scan.source,
    vin: scan.vin,
    protocol: scan.protocol,
    dtcCount: scan.dtcCount,
    dtcs: scan.dtcs.map(d => d.code),
    scannedAt: scan.scannedAt,
  };
}

export function createDiagnosticsDomain({ db, context }: DomainDeps) {
  /**
   * Confirm a vehicle is one this caller may reach, and return its shop.
   *
   * Scoped to context.shopIds, so a vehicle id belonging to another tenant
   * comes back empty and is reported as not found — never as "forbidden",
   * which would confirm the id is real.
   */
  async function vehicleShop(vehicleId: string): Promise<string> {
    const { data, error } = await db
      .from('vehicles')
      .select('id, shop_id')
      .eq('id', vehicleId)
      .in('shop_id', context.shopIds)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new DiagnosticError('VEHICLE_NOT_FOUND', 'No such vehicle.');
    return String((data as Record<string, unknown>).shop_id ?? context.shopId);
  }

  async function listForVehicle(vehicleId: string, limit = 50): Promise<DomainDiagnosticScan[]> {
    // Verify the vehicle is reachable first, so this never leaks the existence
    // of scans for a vehicle in another tenant.
    await vehicleShop(vehicleId);

    const { data, error } = await db
      .from('vehicle_diagnostic_scans')
      .select('*')
      .eq('vehicle_id', vehicleId)
      .in('shop_id', context.shopIds)
      .order('created_at', { ascending: false })
      .limit(Math.min(Math.max(limit, 1), 200));
    if (error) throw error;
    return (data ?? []).map(mapRow);
  }

  async function record(vehicleId: string, input: DiagnosticScanInput): Promise<DomainDiagnosticScan> {
    requireCapability(context, 'diagnostics.manage', 'record diagnostic scans');

    // The scan lands in the vehicle's own shop, verified reachable above.
    const shopId = await vehicleShop(vehicleId);

    const vin = normalizeVin(input.vin);
    const problem = vinProblem(vin);
    if (problem) throw new DiagnosticError('VIN_INVALID', problem);

    const dtcs = asArray<DiagnosticDtc>(input.dtcs, 'dtcs');
    const liveSnapshot = asArray<DiagnosticReading>(input.liveSnapshot, 'liveSnapshot');

    const { data, error } = await db
      .from('vehicle_diagnostic_scans')
      .insert({
        shop_id: shopId,
        vehicle_id: vehicleId,
        source: normalizeSource(input.source),
        vin,
        protocol: (input.protocol ?? '').trim() || null,
        battery_voltage: input.batteryVoltage ?? null,
        dtc_count: dtcs.length,
        dtcs,
        live_snapshot: liveSnapshot,
        notes: (input.notes ?? '').trim() || null,
        scanned_at: input.scannedAt ?? null,
        created_by_api_key_id: context.actor.apiKey?.id ?? null,
      })
      .select()
      .single();
    if (error) throw error;

    const scan = mapRow(data);
    await writeAuditEvent(db, context, {
      action: AUDIT.diagnosticScanRecorded,
      entityType: 'diagnostic_scan',
      entityId: scan.id,
      after: auditView(scan),
    });
    return scan;
  }

  return { listForVehicle, record };
}
