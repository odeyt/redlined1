/**
 * Signed-out requests: private areas redirect to /login, retired marketing URLs
 * answer 410, everything else is left to Next.js (404). llms.txt is public.
 */
import fs from 'node:fs';
import path from 'node:path';
import { isGatedPagePath, isGonePath, config } from '../../../proxy';
import { FAQS } from '@/components/marketing/faqData';
import { PLANS } from '@/components/marketing/planData';

const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8');

describe('signed-out page routing', () => {
  it('keeps private areas behind /login', () => {
    for (const p of ['/admin', '/admin/accounts', '/auth/error', '/inspection/abc', '/status/abc', '/portal', '/portal/x/y', '/qa', '/qa/']) {
      expect([p, isGatedPagePath(p)]).toEqual([p, true]);
    }
  });

  it('does not treat unknown or lookalike paths as private', () => {
    for (const p of ['/invoicing', '/blog', '/compare', '/administrator', '/statuses', '/pricing-old']) {
      expect([p, isGatedPagePath(p)]).toEqual([p, false]);
    }
  });

  it('answers 410 only for the retired marketing URLs', () => {
    for (const p of ['/tools/labor-rate-calculator', '/resources/repair-order-template', '/auto-repair-estimate-software/']) {
      expect([p, isGonePath(p)]).toEqual([p, true]);
    }
    for (const p of ['/', '/pricing', '/features', '/login', '/invoicing']) {
      expect([p, isGonePath(p)]).toEqual([p, false]);
    }
  });

  it('never redirects /pricing, /features or /llms.txt to /login', () => {
    expect(config.matcher[0]).toContain('llms.txt');
    const src = read('proxy.ts');
    expect(src).toMatch(/'\/pricing', '\/features'/);
  });
});

describe('llms.txt', () => {
  const txt = read('public/llms.txt');

  it('states every published plan price from planData', () => {
    for (const plan of PLANS.filter(p => p.monthly)) {
      expect(txt).toContain(`${plan.name}: $${plan.monthly} per month`);
    }
  });

  it('claims nothing the site does not publish', () => {
    expect(txt).not.toMatch(/aggregateRating|\d+\s*(shops|customers|users)|SOC ?2|ISO ?27001|guarantee(d)? uptime/i);
  });
});

describe('FAQ data', () => {
  it('has a non-empty answer for every question, so FAQPage JSON-LD is never empty', () => {
    expect(FAQS.length).toBeGreaterThan(0);
    for (const f of FAQS) {
      expect(f.q.length).toBeGreaterThan(0);
      expect(f.a.length).toBeGreaterThan(0);
    }
  });
});
