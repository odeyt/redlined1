import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Help & Manual — RedlineD1',
  description: 'Step-by-step RedlineD1 guides for shop intake, inspections, estimates, repair orders, invoices and payments.',
  alternates: { canonical: 'https://www.redlined1.com/help' },
  robots: { index: true, follow: true },
};

export default function HelpLayout({ children }: { children: ReactNode }) {
  return children;
}
