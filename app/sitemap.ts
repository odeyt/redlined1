import type { MetadataRoute } from 'next';
import { sitemapEntries } from '@/lib/seo/publicPages';

export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  // Only report lastModified when the content change date is known.
  return sitemapEntries();
}
