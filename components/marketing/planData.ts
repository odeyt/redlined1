/**
 * Plan names, prices and feature lists. Shared by the visible pricing cards
 * (PricingSection) and the SoftwareApplication JSON-LD (ProductStructuredData)
 * so the structured data cannot drift from the page. Prices are USD
 * ("Prices in USD." is printed under the cards).
 */
export const PLANS = [
  {
    key: 'free',
    name: 'Free Forever',
    monthly: 0,
    annual: 0,
    tagline: 'Seven days of full access, then keep the core tools free — no expiry, no card.',
    badge: null,
    featured: false,
    features: [
      // 'Full platform access' used to head this list. It is true for the first

      // seven days and not after: getPlanStatus() drops an expired trial to

      // 'free', and canAccess() then allows FREE_MODULES only — so listing it as

      // a Free Forever feature promised something the plan gate takes away.

      '7 days of full access to start',
      'Core tools free after that',
      'Up to 10 jobs',
      'Digital inspections',
      'Customer share links',
      'Email reports',
    ],
    cta: 'Start Free',
    ctaStyle: 'outline',
  },
  {
    key: 'solo',
    name: 'Solo',
    monthly: 24,
    annual: 240,
    tagline: 'For independent and mobile mechanics.',
    badge: 'Mobile Mechanics',
    featured: false,
    features: [
      '1 technician seat',
      'Unlimited jobs',
      'Digital inspections + photos',
      'Customer approval workflow',
      'Estimates & invoices',
      'Vehicle history',
    ],
    cta: 'Get Solo',
    ctaStyle: 'outline',
  },
  {
    key: 'starter',
    name: 'Starter',
    monthly: 49,
    annual: 490,
    tagline: 'For small shops building a team.',
    badge: null,
    featured: false,
    features: [
      'Up to 3 technician seats',
      'Everything in Solo',
      'Team job assignments',
      'Multi-bay scheduling',
      'Inventory tracking',
      'Priority support',
    ],
    cta: 'Get Starter',
    ctaStyle: 'outline',
  },
  {
    key: 'professional',
    name: 'Professional',
    monthly: 99,
    annual: 990,
    tagline: 'For growing shops that want intelligence.',
    badge: 'Most Popular',
    featured: true,
    features: [
      'Up to 8 technician seats',
      'Everything in Starter',
      'AI repair intelligence',
      'Owner Command Center',
      'Customer retention alerts',
      'Performance analytics',
      'AI estimate assistant',
    ],
    cta: 'Get Professional',
    ctaStyle: 'primary',
  },
  {
    key: 'business',
    name: 'Business',
    monthly: 179,
    annual: 1790,
    tagline: 'For larger and multi-location operations.',
    badge: null,
    featured: false,
    features: [
      'Unlimited technician seats',
      'Everything in Professional',
      'Multi-location dashboard',
      'Fleet management',
      'Custom inspection templates',
      'Dedicated onboarding',
    ],
    cta: 'Get Business',
    ctaStyle: 'outline',
  },
  {
    key: 'enterprise',
    name: 'Enterprise',
    monthly: null,
    annual: null,
    tagline: 'For groups, chains, and custom deployments.',
    badge: null,
    featured: false,
    features: [
      'Everything in Business',
      'Custom contract & SLA',
      'White-label options',
      'API access',
      'Custom integrations',
      'Dedicated account manager',
    ],
    cta: 'Contact Sales',
    ctaStyle: 'outline',
  },
];
