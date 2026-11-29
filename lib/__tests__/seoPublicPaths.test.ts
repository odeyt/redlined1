import { isSeoPagePath } from '@/lib/marketing/publicPaths';
import sitemap from '@/app/sitemap';

describe('public marketing route boundary', () => {
  it.each(['/mobile-mechanic-software', '/digital-vehicle-inspection-software'])('allows only the exact content route %s', path => {
    expect(isSeoPagePath(path)).toBe(true);
    expect(isSeoPagePath(`${path}/`)).toBe(true);
    expect(isSeoPagePath(`${path}/admin`)).toBe(false);
    expect(isSeoPagePath(`${path}-private`)).toBe(false);
  });

  it.each(['/', '/admin', '/api/customers', '/portal/token', '/billing', '/login'])('does not bypass existing routing for %s', path => {
    expect(isSeoPagePath(path)).toBe(false);
  });

  it('publishes unique canonical URLs for the acquisition pages without made-up freshness', () => {
    const entries = sitemap();
    const urls = entries.map(entry => entry.url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls).toEqual(expect.arrayContaining([
      'https://www.redlined1.com/',
      'https://www.redlined1.com/mobile-mechanic-software',
      'https://www.redlined1.com/digital-vehicle-inspection-software',
      'https://www.redlined1.com/shop-audit',
      'https://www.redlined1.com/shop-owner-demo',
      'https://www.redlined1.com/contact-sales',
      'https://www.redlined1.com/help',
      'https://www.redlined1.com/privacy',
      'https://www.redlined1.com/terms',
      'https://www.redlined1.com/refund-policy',
    ]));
    expect(urls.some(url => /\/(login|signup|forgot-password|reset-password|admin|api|auth|billing|portal)(\/|$)/.test(url))).toBe(false);
    expect(entries.every(entry => !entry.lastModified)).toBe(true);
  });
});
