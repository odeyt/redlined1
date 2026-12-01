import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Contact Sales — RedlineD1',
  description: 'Talk to RedlineD1 about plans, data migration, or a question about your shop.',
  alternates: { canonical: 'https://www.redlined1.com/contact-sales' },
  robots: { index: true, follow: true },
};

export default function ContactSalesLayout({ children }: { children: ReactNode }) {
  return children;
}