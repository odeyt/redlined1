/**
 * Downloads one shop-assets object with the service role.
 * Used to hand a photo or a voice note to the AI provider without asking
 * the provider to fetch a URL. Server-only.
 */
import 'server-only';
import { getAdminDb } from '@/lib/supabaseServer';
import { SHOP_ASSETS_BUCKET } from '@/lib/storage/storagePath';

export async function downloadShopAsset(
  path: string,
  maxBytes: number,
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const { data, error } = await getAdminDb().storage.from(SHOP_ASSETS_BUCKET).download(path);
  if (error || !data) return null;
  if (data.size > maxBytes) return null;
  const bytes = new Uint8Array(await data.arrayBuffer());
  if (bytes.byteLength > maxBytes) return null;
  return { bytes, contentType: data.type || 'application/octet-stream' };
}
