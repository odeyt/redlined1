import { MarketingHeader } from '@/components/marketing/MarketingHeader';
import { WorkflowSection } from '@/components/marketing/WorkflowSection';
import { DVISection } from '@/components/marketing/DVISection';
import { CommandCenterSection } from '@/components/marketing/CommandCenterSection';
import { RepairIntelligenceSection } from '@/components/marketing/RepairIntelligenceSection';
import { VehicleIntelligenceSection } from '@/components/marketing/VehicleIntelligenceSection';
import { ServiceAdvisorSection } from '@/components/marketing/ServiceAdvisorSection';
import { CustomerIntelligenceSection } from '@/components/marketing/CustomerIntelligenceSection';
import { MultiLocationSection } from '@/components/marketing/MultiLocationSection';
import { FinalCTA } from '@/components/marketing/FinalCTA';
import { MarketingFooter } from '@/components/marketing/MarketingFooter';
import { colors } from '@/components/marketing/theme';

/**
 * /features — the product tour page. Before this route existed, /features
 * redirected signed-out visitors to /login (Search Console flagged its
 * noindex tag and its absence from the sitemap). Sections are the same ones
 * the homepage carries, so the two can never drift apart.
 */
export default function FeaturesPage() {
  return (
    <main style={{ background: colors.surfaceBg, fontFamily: "'Inter', system-ui, sans-serif" }}>
      <a href="#main-content" className="rd1-skip-link">
        Skip to main content
      </a>

      <MarketingHeader />

      <div id="main-content">
        <WorkflowSection />
        <DVISection />
        <CommandCenterSection />
        <RepairIntelligenceSection />
        <VehicleIntelligenceSection />
        <ServiceAdvisorSection />
        <CustomerIntelligenceSection />
        <MultiLocationSection />
        <FinalCTA />
      </div>

      <MarketingFooter />
    </main>
  );
}
