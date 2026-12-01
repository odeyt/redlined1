import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/**
 * Google was showing this URL for brand searches ("redline1", "redline one").
 * noindex, follow drops it without hiding the homepage link. robots.txt must
 * keep allowing /login — a disallowed URL is never recrawled, so the noindex
 * would not be seen. The form itself is unchanged.
 */
export const metadata: Metadata = {
  title: 'Sign in — RedlineD1',
  robots: { index: false, follow: true },
};

export default function LoginLayout({ children }: { children: ReactNode }) {
  return children;
}
