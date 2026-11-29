import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/** Checkout return screens (/billing/success, /billing/canceled). */
export const metadata: Metadata = {
  title: 'Checkout — RedlineD1',
  robots: { index: false, follow: true },
};

export default function BillingLayout({ children }: { children: ReactNode }) {
  return children;
}
