/**
 * A stored estimate line as the editor holds it: every number a string, so a
 * half-typed value survives.
 */
import type { EstimateLine } from '../domain/estimates';
import type { LineType } from '../domain/lineType';
import type { PartsSourceSnapshot } from '../parts/snapshot';

export type FormLine = {
  description: string; laoDescription: string; qty: string; cost: string;
  markup: string; rate: string; currency: string;
  type?: LineType;
  /** Part number, when the line came from Parts Intelligence. */
  note?: string;
  /** Frozen provider snapshot. Absent on every hand-typed line. */
  partsSource?: PartsSourceSnapshot;
};

export function toFormLine(l: EstimateLine): FormLine {
  return {
    type: l.type,
    description: l.description,
    laoDescription: l.laoDescription || '',
    qty: String(l.qty),
    cost: l.cost != null ? String(l.cost) : '',
    markup: l.markup != null ? String(l.markup) : '',
    rate: String(l.rate),
    currency: l.currency || '',
    // The editor has no field for either, so they must ride along or the next
    // save erases them.
    note: l.note ?? '',
    ...(l.partsSource ? { partsSource: l.partsSource } : {}),
  };
}
