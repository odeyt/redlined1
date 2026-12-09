/**
 * What kind of thing an invoice or estimate line bills.
 *
 * Rides inside the `lines` JSONB, so a line saved before this existed simply
 * has no `type`. It stays unclassified until someone chooses one: sales tax is
 * filed from these, so nothing here may guess from the description.
 */
export type LineType = 'parts' | 'labor' | 'other';

export const LINE_TYPE_OPTIONS: readonly { value: LineType; label: string }[] = [
  { value: 'parts', label: 'Parts' },
  { value: 'labor', label: 'Labor' },
  { value: 'other', label: 'Other' },
];

/** The stored value if it is a real type, otherwise undefined (unclassified). */
export function asLineType(value: unknown): LineType | undefined {
  return value === 'parts' || value === 'labor' || value === 'other' ? value : undefined;
}
