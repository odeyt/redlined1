/**
 * For a role that may not see part cost (technicians; and the advisor voice
 * assistant, which never says cost: owner decision 2026-12-18), a parts search
 * result keeps what the part is and loses every figure and link that says
 * what it costs. A search result's prices are all source prices.
 */
import { stripPartCost, PART_COST_FIELDS } from '../costVisibility';
import type { NormalizedPartResult } from '../types';

const RESULT: NormalizedPartResult & { recommendation: { score: number; label: string; reasons: string[] } } = {
  provider: 'ebay',
  providerListingId: 'v1|123|0',
  title: 'ProACT ACT976 Front Brake Pads',
  brand: 'Akebono',
  manufacturerPartNumber: 'ACT976',
  oemNumbers: ['04465-0K340'],
  imageUrl: 'https://i.ebayimg.com/x.jpg',
  productUrl: 'https://www.ebay.com/itm/123',
  affiliateUrl: 'https://partner.example/123',
  currency: 'USD',
  itemPrice: 64.95,
  shippingCost: 8,
  estimatedTax: 1.2,
  estimatedImportDuty: 3.4,
  landedCost: 72.95,
  landedCostCompleteness: 'partial',
  availability: 'In stock',
  condition: 'New',
  sellerName: 'brakes-direct',
  fitmentStatus: 'verified',
  fitmentReason: 'eBay confirms compatibility with 2019 Toyota Tacoma.',
  sourceCheckedAt: '2026-12-12T00:00:00.000Z',
  recommendation: {
    score: 91,
    label: 'best_overall',
    reasons: [
      'Verified fitment for this vehicle',
      'Lowest landed cost of the results',
      'Landed cost excludes tax and import duty, which are not published',
      'Akebono is a recognised manufacturer',
    ],
  },
};

describe('stripPartCost', () => {
  const stripped = stripPartCost(RESULT);

  it('removes every price and every listing link', () => {
    for (const field of PART_COST_FIELDS) {
      expect(stripped).not.toHaveProperty(field);
    }
  });

  it('leaves no price anywhere in the result', () => {
    const text = JSON.stringify(stripped);
    for (const figure of ['64.95', '72.95', '"shippingCost"', '1.2', '3.4']) {
      expect(text).not.toContain(figure);
    }
  });

  it('keeps what the part is', () => {
    expect(stripped).toMatchObject({
      title: RESULT.title,
      brand: 'Akebono',
      manufacturerPartNumber: 'ACT976',
      oemNumbers: ['04465-0K340'],
      fitmentStatus: 'verified',
      availability: 'In stock',
      condition: 'New',
      currency: 'USD',
    });
  });

  it('drops recommendation reasons that compare prices, and keeps the rest', () => {
    expect(stripped.recommendation.reasons).toEqual([
      'Verified fitment for this vehicle',
      'Akebono is a recognised manufacturer',
    ]);
    expect(stripped.recommendation.score).toBe(91);
  });

  it('does not change the result it was given', () => {
    expect(RESULT.landedCost).toBe(72.95);
    expect(RESULT.recommendation.reasons).toHaveLength(4);
  });
});
