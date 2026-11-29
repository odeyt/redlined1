/**
 * Which URLs the public site asks Google to index.
 *
 * The sitemap is built by scanning app/ for static page.tsx routes, then
 * keeping only the ones a signed-out visitor can actually open. That is the
 * proxy's PUBLIC_PATHS list, the exact SEO content routes, and "/" — which
 * proxy.ts rewrites to /landing-preview when there is no session.
 *
 * A route that is not on that list redirects to /login. Putting it in the
 * sitemap is how /login became the page Google showed for brand searches.
 * New marketing pages are picked up once they are public. A static page that
 * is neither public, nor an auth screen, nor under a private prefix fails
 * the unit test until someone classifies it.
 *
 * /landing-preview is the homepage document, so its own URL is not a second
 * sitemap entry. Its canonical is https://www.redlined1.com.
 */
import fs from 'node:fs';
import path from 'node:path';
import { isSeoPagePath } from '../marketing/publicPaths';

export const SITE_ORIGIN = 'https://www.redlined1.com';

/**
 * Signed-out pages that must send noindex, follow. They stay crawlable:
 * robots.txt must not Disallow them, or Google never sees the noindex.
 */
export const NOINDEX_FOLLOW_PATHS = [
  '/login',
  '/signup',
  '/forgot-password',
  '/reset-password',
  '/auth/error',
  '/billing/success',
  '/billing/canceled',
] as const;

/** Layout that carries the noindex metadata for each path above. */
export const NOINDEX_FOLLOW_LAYOUT_FILES: Record<(typeof NOINDEX_FOLLOW_PATHS)[number], string> = {
  '/login': 'app/login/layout.tsx',
  '/signup': 'app/signup/layout.tsx',
  '/forgot-password': 'app/forgot-password/layout.tsx',
  '/reset-password': 'app/reset-password/layout.tsx',
  '/auth/error': 'app/auth/layout.tsx',
  '/billing/success': 'app/billing/layout.tsx',
  '/billing/canceled': 'app/billing/layout.tsx',
};

/** Customer-token documents. noindex, nofollow, and never in the sitemap. */
export const NOINDEX_NOFOLLOW_LAYOUT_FILES = [
  'app/status/layout.tsx',
  'app/inspection/layout.tsx',
  'app/portal/[token]/page.tsx',
] as const;

/**
 * Disallow prefixes. /billing/ is intentionally absent: the only pages there
 * are the checkout return screens, which send noindex and have to be crawled
 * for that to count. Billing APIs are under /api/.
 */
export const ROBOTS_DISALLOW = ['/api/', '/admin/', '/auth/'] as const;

const HOME_ALIAS = '/landing-preview';

const EXCLUDED_PREFIXES = ['/admin', '/api', '/auth', '/billing', '/portal', '/status', '/inspection'];

const LEGAL_PATHS = new Set(['/privacy', '/terms', '/refund-policy']);

const PAGE_FILES = new Set(['page.tsx', 'page.ts', 'page.jsx', 'page.js']);

export type PublicPageClass = 'indexable' | 'noindex-follow' | 'excluded' | 'unlisted';

export interface SitemapEntry {
  url: string;
  changeFrequency: 'weekly' | 'monthly' | 'yearly';
  priority: number;
}

export function absoluteUrl(pathname: string): string {
  if (pathname === '/') return `${SITE_ORIGIN}/`;
  return `${SITE_ORIGIN}${pathname}`;
}

export function discoverStaticPagePaths(appDir = path.join(process.cwd(), 'app')): string[] {
  if (!fs.existsSync(appDir)) {
    throw new Error(`Cannot scan routes: ${appDir} does not exist`);
  }
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'api' || entry.name === '__tests__' || entry.name === 'node_modules' || entry.name.startsWith('_')) {
        continue;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!PAGE_FILES.has(entry.name)) continue;
      const urlPath = routeFromPageDir(appDir, dir);
      if (urlPath) found.push(urlPath);
    }
  };
  walk(appDir);
  return [...new Set(found)].sort((a, b) => a.localeCompare(b));
}

export function classifyPublicPage(pathname: string): PublicPageClass {
  if ((NOINDEX_FOLLOW_PATHS as readonly string[]).includes(pathname)) return 'noindex-follow';
  if (pathname === HOME_ALIAS) return 'excluded';
  if (EXCLUDED_PREFIXES.some(prefix => pathname === prefix || pathname.startsWith(`${prefix}/`))) return 'excluded';
  if (isSignedOutReachable(pathname)) return 'indexable';
  return 'unlisted';
}

export function indexablePaths(): string[] {
  return discoverStaticPagePaths().filter(pathname => classifyPublicPage(pathname) === 'indexable');
}

export function sitemapEntries(): SitemapEntry[] {
  return indexablePaths().map(pathname => {
    const url = absoluteUrl(pathname);
    if (pathname === '/') return { url, changeFrequency: 'weekly', priority: 1 };
    if (LEGAL_PATHS.has(pathname)) return { url, changeFrequency: 'yearly', priority: 0.3 };
    return { url, changeFrequency: 'monthly', priority: 0.8 };
  });
}

/** True when a signed-out request is served the page instead of /login. */
export function isSignedOutReachable(pathname: string): boolean {
  if (pathname === '/') return true;
  if (isSeoPagePath(pathname)) return true;
  return readPublicPathPrefixes().some(prefix => pathname === prefix || pathname.startsWith(prefix));
}

function routeFromPageDir(appDir: string, dir: string): string | null {
  const rel = path.relative(appDir, dir);
  const segments = rel === '' ? [] : rel.split(path.sep);
  const urlSegments: string[] = [];
  for (const segment of segments) {
    if (segment.startsWith('(') && segment.endsWith(')')) continue;
    if (segment.startsWith('@') || segment.startsWith('_')) return null;
    if (segment.includes('[')) return null;
    urlSegments.push(segment);
  }
  if (urlSegments.length === 0) return '/';
  return `/${urlSegments.join('/')}`;
}

/**
 * The proxy allow-list, read from proxy.ts so the sitemap cannot drift from
 * the gate that actually decides whether a crawler is sent to /login.
 */
function readPublicPathPrefixes(): string[] {
  const src = fs.readFileSync(path.join(process.cwd(), 'proxy.ts'), 'utf8');
  const marker = 'const PUBLIC_PATHS = [';
  const start = src.indexOf(marker);
  if (start < 0) throw new Error('proxy.ts is missing PUBLIC_PATHS');
  const end = src.indexOf('];', start);
  if (end < 0) throw new Error('proxy.ts PUBLIC_PATHS is not closed');
  return [...src.slice(start, end).matchAll(/'([^']+)'/g)].map(match => match[1]);
}
