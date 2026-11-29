import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/** Per-customer inspection share. The link is the secret; do not index or follow it. */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function InspectionLayout({ children }: { children: ReactNode }) {
  return children;
}
