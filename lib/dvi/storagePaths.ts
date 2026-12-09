/**
 * Object keys for inspection photos and voice notes.
 *
 * Voice is kept for as long as the inspection exists. There is no time-based
 * purge. deleteInspection removes these keys after the row is gone.
 */
import { toStoragePath } from '@/lib/storage/storagePath';

/** A stored shop-assets key, whether the row holds the key or a legacy URL. */
export function storedAssetPath(value: string | null | undefined): string | null {
  if (!value) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value) && !value.startsWith('/')) {
    const bare = value.split('?')[0].split('#')[0];
    return bare || null;
  }
  return toStoragePath(value);
}

export function inspectionVoiceObjectPath(inspectionId: string, itemId: string, ext: string): string {
  if (!/^[a-zA-Z0-9-]{8,}$/.test(inspectionId)) throw new Error('Invalid inspection');
  if (!itemId || itemId !== itemId.replace(/[^a-zA-Z0-9_-]/g, '')) throw new Error('Invalid checklist item');
  const cleanExt = ext === 'm4a' ? 'm4a' : 'webm';
  return `inspections/${inspectionId}/${itemId}-voice.${cleanExt}`;
}

export function collectInspectionAssetPaths(
  inspectionId: string,
  items: Array<Record<string, unknown>>,
): string[] {
  const prefix = `inspections/${inspectionId}/`;
  const out = new Set<string>();
  for (const item of items) {
    for (const key of ['photoUrl', 'voicePath'] as const) {
      const value = item[key];
      if (typeof value !== 'string') continue;
      const path = storedAssetPath(value);
      if (path && path.startsWith(prefix) && !path.includes('..')) out.add(path);
    }
  }
  return [...out];
}
