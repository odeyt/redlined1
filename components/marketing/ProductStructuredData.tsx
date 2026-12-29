import { FAQS } from './faqData';
import { PLANS } from './planData';

/**
 * SoftwareApplication and FAQPage JSON-LD for the public marketing pages.
 *
 * Rules this file keeps, same as MarketingStructuredData:
 *  - Only facts the public site already states. No aggregateRating, review,
 *    userCount or award, because the site publishes none. Google's software
 *    rich result needs a rating, so this will not produce a rich result; it
 *    gives crawlers and AI assistants a machine-readable product and price
 *    summary.
 *  - Prices come from planData.ts, the same array the pricing cards render.
 *  - The FAQ text comes from faqData.ts, the same array the accordion renders.
 *  - Enterprise has no public price, so it gets no Offer.
 */

const ORIGIN = 'https://www.redlined1.com';

function jsonLd(data: unknown) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }}
    />
  );
}

export function SoftwareApplicationJsonLd({ withOffers = false }: { withOffers?: boolean }) {
  const offers = PLANS.filter(p => p.monthly !== null).map(p => ({
    '@type': 'Offer',
    name: p.name,
    description: p.tagline,
    url: `${ORIGIN}/pricing`,
    price: String(p.monthly),
    priceCurrency: 'USD',
    priceSpecification: {
      '@type': 'UnitPriceSpecification',
      price: String(p.monthly),
      priceCurrency: 'USD',
      billingDuration: 'P1M',
    },
  }));

  return jsonLd({
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    '@id': `${ORIGIN}/#software`,
    name: 'RedlineD1',
    url: `${ORIGIN}/`,
    description:
      'Auto repair shop software for inspections, estimates, invoices and vehicle history. Built for independent shops and mobile mechanics.',
    applicationCategory: 'BusinessApplication',
    // FAQ: "a mobile-ready, installable web app (PWA) that works on iOS and Android".
    operatingSystem: 'Web browser; installable web app (PWA) on iOS and Android',
    publisher: { '@id': `${ORIGIN}/#organization` },
    ...(withOffers ? { offers } : {}),
  });
}

export function FaqJsonLd({ items }: { items?: { q: string; a: string }[] }) {
  const list = items ?? FAQS;
  return jsonLd({
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: list.map(item => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: { '@type': 'Answer', text: item.a },
    })),
  });
}
