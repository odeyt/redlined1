import { AuthHashRedirect } from '@/components/AuthHashRedirect';
import { MarketingHeader } from '@/components/marketing/MarketingHeader';
import { HeroSection } from '@/components/marketing/HeroSection';
import { ProofStrip } from '@/components/marketing/ProofStrip';
import { FounderOriginSection } from '@/components/marketing/FounderOriginSection';
import { PainPointsSection } from '@/components/marketing/PainPointsSection';
import { ComparisonSection } from '@/components/marketing/ComparisonSection';
import { TimeSavingsCalculator } from '@/components/marketing/TimeSavingsCalculator';
import { RevenueOpportunityCalculator } from '@/components/marketing/RevenueOpportunityCalculator';
import { WorkflowSection } from '@/components/marketing/WorkflowSection';
import { CommandCenterSection } from '@/components/marketing/CommandCenterSection';
import { RepairIntelligenceSection } from '@/components/marketing/RepairIntelligenceSection';
import { VehicleIntelligenceSection } from '@/components/marketing/VehicleIntelligenceSection';
import { ServiceAdvisorSection } from '@/components/marketing/ServiceAdvisorSection';
import { CustomerIntelligenceSection } from '@/components/marketing/CustomerIntelligenceSection';
import { MigrationSection } from '@/components/marketing/MigrationSection';
import { MobileMechanicSection } from '@/components/marketing/MobileMechanicSection';
import { DVISection } from '@/components/marketing/DVISection';
import { MultiLocationSection } from '@/components/marketing/MultiLocationSection';
import { IntelligencePhilosophySection } from '@/components/marketing/IntelligencePhilosophySection';
import { ProductEvolutionSection } from '@/components/marketing/ProductEvolutionSection';
import { DemoVideoSection } from '@/components/marketing/DemoVideoSection';
import { TestimonialSection } from '@/components/marketing/TestimonialSection';
import { PricingSection } from '@/components/marketing/PricingSection';
import { ReliabilitySection } from '@/components/marketing/ReliabilitySection';
import { FAQSection } from '@/components/marketing/FAQSection';
import { FinalCTA } from '@/components/marketing/FinalCTA';
import { MarketingFooter } from '@/components/marketing/MarketingFooter';
import { colors } from '@/components/marketing/theme';
import { MarketingStructuredData } from '@/components/marketing/MarketingStructuredData';
import { FaqJsonLd, SoftwareApplicationJsonLd } from '@/components/marketing/ProductStructuredData';

/**
 * /landing-preview is the signed-out homepage. proxy.ts rewrites "/" to this
 * route, so the layout metadata (index, follow, canonical
 * https://www.redlined1.com) is the public homepage metadata. Do not noindex
 * this layout — that would noindex the homepage. The /landing-preview URL
 * itself stays out of the sitemap; it is the same document.
 *
 * Section order matches the master spec's Part 3 narrative: Problem ->
 * Evidence -> Solution -> Business Impact -> Trust -> Trial.
 */
export default function LandingPreviewPage() {
  return (
    <main style={{ background: colors.surfaceBg, fontFamily: "'Inter', system-ui, sans-serif" }}>
      {/* An invite or password reset can land here when Supabase falls back to
          the Site URL. Forward it to /auth/callback rather than showing a
          marketing page to someone trying to set their password. */}
      <AuthHashRedirect />
      <MarketingStructuredData />
      <SoftwareApplicationJsonLd withOffers />
      <FaqJsonLd />
      <a href="#main-content" className="rd1-skip-link">
        Skip to main content
      </a>

      <MarketingHeader />

      <div id="main-content">
        <HeroSection />
        <ProofStrip />
        <MobileMechanicSection />
        <DVISection />
        <FounderOriginSection />
        <PainPointsSection />
        <ComparisonSection />
        <TimeSavingsCalculator />
        <RevenueOpportunityCalculator />
        <WorkflowSection />
        <CommandCenterSection />
        <RepairIntelligenceSection />
        <VehicleIntelligenceSection />
        <ServiceAdvisorSection />
        <CustomerIntelligenceSection />
        <MigrationSection />
        <MultiLocationSection />
        <IntelligencePhilosophySection />
        <ProductEvolutionSection />
        <DemoVideoSection />
        <TestimonialSection />
        <PricingSection />
        <ReliabilitySection />
        <FAQSection />
        <FinalCTA />
      </div>

      <MarketingFooter />
    </main>
  );
}
