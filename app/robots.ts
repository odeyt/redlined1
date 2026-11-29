import type { MetadataRoute } from 'next';
import { indexablePaths, ROBOTS_DISALLOW, SITE_ORIGIN } from '@/lib/seo/publicPages';

export const dynamic = 'force-static';

/**
 * Allow is the indexable public routes, the same set as the sitemap. "/" is
 * one of them, so a path is not blocked merely because it was left off the
 * explicit list. Login, signup and the password pages are not disallowed:
 * Google has to crawl a URL to see its noindex.
 *
 * /billing/ is not disallowed. The only pages there are the checkout return
 * screens, and they send noindex. Billing APIs stay under Disallow: /api/.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: indexablePaths(),
        disallow: [...ROBOTS_DISALLOW],
      },
    ],
    sitemap: `${SITE_ORIGIN}/sitemap.xml`,
  };
}
