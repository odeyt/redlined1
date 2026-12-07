/**
 * The sitemap, robots.txt and noindex tags are one classification of the
 * routes on disk. A new app/page.tsx that nobody classified fails this file
 * instead of silently becoming a URL Google is sent to /login to "index".
 */
import fs from 'node:fs';
import path from 'node:path';
import robots from '@/app/robots';
import sitemap from '@/app/sitemap';
import {
  NOINDEX_FOLLOW_LAYOUT_FILES,
  NOINDEX_FOLLOW_PATHS,
  NOINDEX_NOFOLLOW_LAYOUT_FILES,
  ROBOTS_DISALLOW,
  SITE_ORIGIN,
  classifyPublicPage,
  discoverStaticPagePaths,
  indexablePaths,
  sitemapEntries,
} from '@/lib/seo/publicPages';

const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8');

/**
 * Search Console (2026-11-28) showed impressions for these paths. They are
 * not pages: production answers each with 307 to /login, because the proxy
 * treats an unknown path as private. They must not be added to the sitemap.
 */
const ABSENT_SEARCH_CONSOLE_PATHS = [
  '/auto-repair-invoicing-software',
  '/auto-repair-estimate-software',
  '/repair-order-software',
  '/resources/digital-vehicle-inspection-checklist',
  '/resources/repair-order-template',
  '/tools/labor-rate-calculator',
];

const EXPECTED_INDEXABLE = [
  '/',
  '/contact-sales',
  '/digital-vehicle-inspection-software',
  '/features',
  '/help',
  '/mobile-mechanic-software',
  '/pricing',
  '/privacy',
  '/refund-policy',
  '/shop-audit',
  '/shop-owner-demo',
  '/terms',
];

/** Where each indexable URL's canonical is declared. "/" is the rewrite target. */
const CANONICAL_SOURCES: Record<string, { file: string; href: string }> = {
  '/': { file: 'app/landing-preview/layout.tsx', href: 'https://www.redlined1.com' },
  '/contact-sales': { file: 'app/contact-sales/layout.tsx', href: 'https://www.redlined1.com/contact-sales' },
  '/digital-vehicle-inspection-software': { file: 'app/digital-vehicle-inspection-software/page.tsx', href: '/digital-vehicle-inspection-software' },
  '/help': { file: 'app/help/layout.tsx', href: 'https://www.redlined1.com/help' },
  '/mobile-mechanic-software': { file: 'app/mobile-mechanic-software/page.tsx', href: '/mobile-mechanic-software' },
  '/features': { file: 'app/features/layout.tsx', href: 'https://www.redlined1.com/features' },
  '/pricing': { file: 'app/pricing/layout.tsx', href: 'https://www.redlined1.com/pricing' },
  '/privacy': { file: 'app/privacy/page.tsx', href: 'https://www.redlined1.com/privacy' },
  '/refund-policy': { file: 'app/refund-policy/page.tsx', href: 'https://www.redlined1.com/refund-policy' },
  '/shop-audit': { file: 'app/shop-audit/page.tsx', href: '/shop-audit' },
  '/shop-owner-demo': { file: 'app/shop-owner-demo/page.tsx', href: 'https://www.redlined1.com/shop-owner-demo' },
  '/terms': { file: 'app/terms/page.tsx', href: 'https://www.redlined1.com/terms' },
};

function ruleMatches(pattern: string, pathname: string): boolean {
  return pathname.startsWith(pattern);
}

function robotsRule(): { allow?: string | string[]; disallow?: string | string[] } {
  const rules = robots().rules;
  return Array.isArray(rules) ? rules[0] : rules;
}

/** Google's longest-match rule. On a tie, Allow wins. */
function robotsAllows(pathname: string): boolean {
  const rule = robotsRule();
  const allows = [rule.allow ?? []].flat();
  const disallows = [rule.disallow ?? []].flat();
  const best = (patterns: string[]) => patterns.reduce(
    (longest, pattern) => (ruleMatches(pattern, pathname) ? Math.max(longest, pattern.length) : longest),
    -1,
  );
  const allow = best(allows);
  const disallow = best(disallows);
  if (disallow < 0) return true;
  return allow >= disallow;
}

describe('public route classification', () => {
  it('indexes exactly the public pages that exist today', () => {
    expect(indexablePaths()).toEqual(EXPECTED_INDEXABLE);
    expect(discoverStaticPagePaths().every(pathname => classifyPublicPage(pathname) !== 'unlisted')).toBe(true);
  });

  it('does not invent the Search Console URLs that have no page', () => {
    const discovered = discoverStaticPagePaths();
    for (const pathname of ABSENT_SEARCH_CONSOLE_PATHS) {
      expect(discovered).not.toContain(pathname);
      expect(classifyPublicPage(pathname)).toBe('unlisted');
    }
  });

  it('keeps auth, app and API routes out of the indexable set', () => {
    for (const pathname of ['/login', '/signup', '/forgot-password', '/reset-password', '/admin', '/api/customers', '/portal/token', '/billing/success']) {
      expect(indexablePaths()).not.toContain(pathname);
    }
    expect(classifyPublicPage('/login')).toBe('noindex-follow');
    expect(classifyPublicPage('/landing-preview')).toBe('excluded');
    expect(classifyPublicPage('/admin')).toBe('excluded');
    expect(classifyPublicPage('/admin/accounts')).toBe('excluded');
  });
});

describe('sitemap', () => {
  it('publishes those paths as absolute www URLs with no invented freshness', () => {
    const entries = sitemap();
    expect(entries).toEqual(sitemapEntries());
    expect(entries.map(entry => entry.url)).toEqual(EXPECTED_INDEXABLE.map(pathname => (
      pathname === '/' ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}${pathname}`
    )));
    expect(new Set(entries.map(entry => entry.url)).size).toBe(entries.length);
    expect(entries.every(entry => !entry.lastModified)).toBe(true);
    expect(entries.every(entry => entry.url.startsWith(`${SITE_ORIGIN}/`))).toBe(true);
  });
});

describe('robots.txt', () => {
  it('names the sitemap and does not block any URL it lists', () => {
    const result = robots();
    expect(result.sitemap).toBe(`${SITE_ORIGIN}/sitemap.xml`);
    expect(robotsRule()).toMatchObject({ disallow: [...ROBOTS_DISALLOW] });
    for (const pathname of indexablePaths()) {
      expect(robotsAllows(pathname)).toBe(true);
    }
  });

  it('still lets Google crawl the noindex screens that return a page', () => {
    // /auth/error stays under Disallow: /auth/ with the OAuth callback.
    // Signed-out requests never receive that document; the proxy redirects
    // them to /login, which is allowed and noindexed.
    const crawlable = NOINDEX_FOLLOW_PATHS.filter(pathname => pathname !== '/auth/error');
    for (const pathname of crawlable) {
      expect(robotsAllows(pathname)).toBe(true);
    }
    expect(robotsAllows('/auth/error')).toBe(false);
    expect(ROBOTS_DISALLOW).not.toContain('/billing/');
  });

  it('still blocks API, admin and auth prefixes', () => {
    expect(robotsAllows('/api/customers')).toBe(false);
    expect(robotsAllows('/admin/')).toBe(false);
    expect(robotsAllows('/admin/accounts')).toBe(false);
    expect(robotsAllows('/auth/callback')).toBe(false);
  });
});

describe('noindex tags', () => {
  it('puts noindex, follow on every auth and checkout screen', () => {
    for (const pathname of NOINDEX_FOLLOW_PATHS) {
      const src = read(NOINDEX_FOLLOW_LAYOUT_FILES[pathname]);
      expect(src).toMatch(/index:\s*false/);
      expect(src).toMatch(/follow:\s*true/);
    }
  });

  it('puts noindex, nofollow on customer token documents', () => {
    for (const file of NOINDEX_NOFOLLOW_LAYOUT_FILES) {
      const src = read(file);
      expect(src).toMatch(/index:\s*false/);
      expect(src).toMatch(/follow:\s*false/);
    }
  });

  it('leaves the login and signup forms in place', () => {
    expect(read('app/login/page.tsx')).toMatch(/signIn\(/);
    expect(read('app/signup/page.tsx')).toMatch(/supabase\.auth\.signUp\(/);
    expect(read('app/forgot-password/page.tsx')).toMatch(/resetPasswordForEmail\(/);
    expect(read('app/reset-password/page.tsx')).toMatch(/updateUser\(/);
  });
});

describe('canonicals', () => {
  it('points each indexable page at its own www URL', () => {
    expect(read('app/layout.tsx')).toMatch(/metadataBase: new URL\('https:\/\/www\.redlined1\.com'\)/);
    for (const pathname of EXPECTED_INDEXABLE) {
      const source = CANONICAL_SOURCES[pathname];
      expect(source).toBeTruthy();
      const src = read(source.file);
      expect(src).toContain(source.href);
      if (pathname === '/') {
        expect(src).not.toContain('https://www.redlined1.com/landing-preview');
      }
    }
  });
});

describe('response headers', () => {
  it('repeats the noindex paths as X-Robots-Tag rules', () => {
    const config = read('next.config.ts');
    expect(config).toMatch(/NOINDEX_FOLLOW_PATHS/);
    expect(config).toMatch(/X-Robots-Tag', value: 'noindex, follow'/);
  });
});
