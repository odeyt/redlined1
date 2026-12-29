/**
 * FAQ copy shared by the visible accordion (FAQSection) and the FAQPage JSON-LD
 * (ProductStructuredData). One source, so the markup can never describe text
 * the page does not show. Kept out of FAQSection.tsx because that file is a
 * client component and a server component cannot read its exports.
 */
export type FaqItem = {
  cat: string;
  q: string;
  a: string;
  cta?: { label: string; href?: string; planId?: string; type: string };
};
export const FAQS: FaqItem[] = [
  {
    cat: 'General',
    q: 'Is RedlineD1 ready for a real shop today?',
    a: "Yes — it's built and used inside an active two-location repair business. Core job management, estimates, invoices, digital inspections, and customer history are all live. Some intelligence features are still expanding; see the Product Evolution section for what's available now versus rolling out.",
  },
  {
    cat: 'General',
    q: 'Can I import my existing data?',
    a: 'Parts and inventory data can be imported today via CSV or Excel. Full-shop migration support is expanding. See the Migration section for tier options including Assisted and White-Glove onboarding.',
  },
  {
    cat: 'General',
    q: 'Is there a native mobile app?',
    a: 'RedlineD1 is a mobile-ready, installable web app (PWA) that works on iOS and Android today. Native App Store apps are on the roadmap, not yet available.',
  },
  {
    cat: 'General',
    q: "How does RedlineD1's AI work?",
    a: "It surfaces evidence-based recommendations — what happened, why it matters, what to do — based on your shop's own recorded data. It never replaces technician judgment or hides its reasoning.",
  },
  {
    cat: 'General',
    q: 'Can I run more than one shop location?',
    a: 'Yes. Multi-location data is available today. Business and Enterprise plans include a unified multi-location dashboard with cross-location job visibility.',
  },
  {
    cat: 'General',
    q: "What if I decide RedlineD1 isn't the right fit?",
    a: 'You can export your data and cancel at any time. No lock-in, no cancellation fees. Contact our team and we will assist with the offboarding.',
  },
  {
    cat: 'Billing & Plans',
    q: 'Do I need a credit card to get started?',
    a: 'No. Every account starts with seven days of full access and no card is required. Afterward you keep the Free plan — core tools, no expiry — or upgrade whenever you need more.',
    cta: { label: 'Start Free', href: '/signup', type: 'link' },
  },
  {
    cat: 'Billing & Plans',
    q: 'Which plan is right for a solo mechanic or mobile mechanic?',
    a: 'The Solo plan at $24/month is purpose-built for independent and mobile mechanics. It includes all core job management, estimates, invoices, digital inspections, and customer history with no seat minimums.',
    cta: { label: 'Get Solo — $24/mo', planId: 'solo', type: 'checkout' },
  },
  {
    cat: 'Billing & Plans',
    q: 'What plan do I need for a small shop with a team?',
    a: 'The Starter plan at $49/month supports up to 3 technician seats and adds team assignments, multi-bay scheduling, and inventory tracking. For AI intelligence and advanced analytics, Professional at $99/month is the most popular choice.',
    cta: { label: 'Get Starter — $49/mo', planId: 'starter', type: 'checkout' },
  },
  {
    cat: 'Billing & Plans',
    q: 'Can I switch plans later?',
    a: 'Yes. You can upgrade or downgrade your plan at any time from inside the app. Upgrades take effect immediately; downgrades apply at the next billing cycle.',
  },
  {
    cat: 'Billing & Plans',
    q: 'Is there a discount for annual billing?',
    a: 'Yes. Annual billing saves approximately 17% versus paying month to month. The saving is shown on the Pricing section for each plan.',
    cta: { label: 'See Pricing', href: '#pricing', type: 'link' },
  },
  {
    cat: 'Billing & Plans',
    q: 'What payment methods are accepted?',
    a: 'Payments are processed securely through Creem. Major credit and debit cards are accepted. All transactions are encrypted and PCI-compliant.',
  },
  {
    cat: 'Digital Inspections',
    q: 'What is a Digital Vehicle Inspection in RedlineD1?',
    a: 'A Digital Vehicle Inspection (DVI) lets technicians record vehicle-condition findings item by item — rating each as Pass, Attention, Fail, or N/A — and attach photos and notes. The completed inspection links to the customer and vehicle record and can be shared as a professional report.',
  },
  {
    cat: 'Digital Inspections',
    q: 'Can technicians complete inspections from a phone?',
    a: 'Yes. RedlineD1 is a responsive, installable web app that works on phones, tablets, and computers. Technicians can complete the full checklist, attach photos, and send the report from any device.',
  },
  {
    cat: 'Digital Inspections',
    q: 'Can inspection findings be connected to an estimate?',
    a: 'Yes. Once an inspection is marked complete, one click creates an estimate — the customer and vehicle details carry over automatically. An AI-assisted estimate draft from inspection findings is also available.',
  },
  {
    cat: 'Digital Inspections',
    q: 'Can customers approve or decline repairs online?',
    a: 'Yes. A secure share link gives the customer a professional inspection report. They can review findings, photos, and technician notes, then approve or decline each recommended repair individually. Their name becomes a timestamped digital approval recorded in the inspection record.',
  },
  {
    cat: 'Digital Inspections',
    q: 'Are inspection photos and records saved permanently?',
    a: "Yes. Every inspection is linked to the customer and vehicle record. Photos are stored securely in the shop's account. Completed inspections remain part of the vehicle's service history for every future visit.",
  },
  {
    cat: 'Mobile Mechanics',
    q: 'Is DVI useful for mobile mechanics?',
    a: "Yes. Mobile mechanics can perform structured vehicle inspections at the customer's location, record findings and capture photos from their phone, share the report via link, and maintain a professional inspection history — all without a physical shop.",
  },
  {
    cat: 'Mobile Mechanics',
    q: 'Do I need a physical shop address to use RedlineD1?',
    a: 'No. RedlineD1 works entirely from a phone, tablet, or laptop. There is no requirement for a fixed location — mobile mechanics can create jobs, send estimates, and invoice customers from anywhere.',
  },
  {
    cat: 'Mobile Mechanics',
    q: 'Can I create and send estimates from my phone at a job site?',
    a: "Yes. Build estimates on the spot — add parts, labor, and notes — and send to the customer before you leave the driveway. The customer receives a professional digital copy immediately.",
  },
  {
    cat: 'Mobile Mechanics',
    q: 'How does scheduling work for mobile mechanics?',
    a: "You create and manage job cards with customer addresses directly in the app. Route-ready scheduling showing the day's jobs with locations and priority is available now. Turn-by-turn navigation integrations are on the roadmap.",
  },
  {
    cat: 'Mobile Mechanics',
    q: 'Can I take customer payment on-site?',
    a: "Yes. You can record cash payments and mark invoices paid on the spot from your phone. Digital payment collection (card-on-file, pay links) is on the roadmap.",
  },
];
