/**
 * Reads stored OBD-II diagnostic scans for the staff vehicle screen.
 *
 * Read-only on purpose. Scans are written only by the Machine API (a shop's
 * local scanner pushing a finished result as service_role); the browser never
 * creates or edits one. RLS on vehicle_diagnostic_scans returns only the
 * signed-in user's own shop's rows, so this is scoped by getShopIds() as a
 * belt-and-braces narrowing on top of the database's decision, matching every
 * other read in the app.
 */
import { supabase } from '@/lib/supabase';
import { getShopIds } from '@/lib/shopStore';

export interface DiagnosticDtc {
  code: string;
  status?: string;
  description?: string;
}

export interface DiagnosticReading {
  pid?: string;
  label?: string;
  value?: string | number | null;
  unit?: string;
  dataSource?: string;
}

export interface DiagnosticScanRecord {
  id: string;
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

function mapRow(row: Record<string, unknown>): DiagnosticScanRecord {
  const s = (v: unknown) => (v == null ? '' : String(v));
  const num = (v: unknown) => (v == null || v === '' ? null : Number(v));
  return {
    id: s(row.id),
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

/**
 * The most recent scans for a vehicle, newest first. Never throws: a missing
 * table (flag never turned on, migration not applied) or any read error yields
 * an empty list, so the panel simply shows "no scans yet" rather than breaking
 * the vehicle screen.
 */
export async function fetchDiagnosticScans(vehicleId: string, limit = 25): Promise<DiagnosticScanRecord[]> {
  if (!vehicleId) return [];
  try {
    const shopIds = getShopIds();
    if (!shopIds.length) return [];
    const { data, error } = await supabase
      .from('vehicle_diagnostic_scans')
      .select('*')
      .eq('vehicle_id', vehicleId)
      .in('shop_id', shopIds)
      .order('created_at', { ascending: false })
      .limit(Math.min(Math.max(limit, 1), 200));
    if (error || !Array.isArray(data)) return [];
    return data.map(mapRow);
  } catch {
    return [];
  }
}
