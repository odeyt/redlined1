import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/** /auth/error. The callback route handler does not render this layout. */
export const metadata: Metadata = {
  title: 'Sign-in link — RedlineD1',
  robots: { index: false, follow: true },
};

export default function AuthLayout({ children }: { children: ReactNode }) {
  return children;
}
