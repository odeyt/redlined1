import { MarketingHeader } from '@/components/marketing/MarketingHeader';
import { PricingSection } from '@/components/marketing/PricingSection';
import { TestimonialSection } from '@/components/marketing/TestimonialSection';
import { FAQSection } from '@/components/marketing/FAQSection';
import { FinalCTA } from '@/components/marketing/FinalCTA';
import { MarketingFooter } from '@/components/marketing/MarketingFooter';
import { colors } from '@/components/marketing/theme';
import { MarketingStructuredData } from '@/components/marketing/MarketingStructuredData';
import { FaqJsonLd, SoftwareApplicationJsonLd } from '@/components/marketing/ProductStructuredData';

/**
 * /pricing — the plans page. Before this route existed, /pricing redirected
 * signed-out visitors to /login (Search Console flagged its noindex tag and
 * its absence from the sitemap). The content is the same PricingSection the
 * homepage carries, so the two can never drift apart.
 */
export default function PricingPage() {
  return (
    <main style={{ background: colors.surfaceBg, fontFamily: "'Inter', system-ui, sans-serif" }}>
      <MarketingStructuredData />
      <SoftwareApplicationJsonLd withOffers />
      <FaqJsonLd />
      <a href="#main-content" className="rd1-skip-link">
        Skip to main content
      </a>

      <MarketingHeader />

      <div id="main-content">
        <PricingSection />
        <TestimonialSection />
        <FAQSection />
        <FinalCTA />
      </div>

      <MarketingFooter />
    </main>
  );
}
