import type { Metadata } from 'next';
import '../landing-preview/landing.css';

/**
 * /pricing is a public marketing page. Its metadata must stay index, follow
 * with its own canonical — before this route existed, /pricing fell through
 * the proxy gate to /login and inherited that page's noindex, follow tag,
 * which is what Search Console flagged.
 */
export const metadata: Metadata = {
  title: 'Pricing | RedlineD1 Shop Management Software',
  description:
    'RedlineD1 pricing for independent auto repair shops and mobile mechanics: start free with no card, then Solo $24/mo, Starter $49/mo, Professional $99/mo and Business $179/mo.',
  metadataBase: new URL('https://www.redlined1.com'),
  alternates: {
    canonical: 'https://www.redlined1.com/pricing',
  },
  openGraph: {
    type: 'website',
    url: 'https://www.redlined1.com/pricing',
    title: 'Pricing | RedlineD1 Shop Management Software',
    description:
      'Start free, no card needed. Plans for solo mechanics, small shops and multi-location businesses.',
    siteName: 'RedlineD1',
    images: [
      {
        url: '/icons/icon-512x512.png',
        width: 512,
        height: 512,
        alt: 'RedlineD1 Logo',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Pricing | RedlineD1 Shop Management Software',
    description:
      'Start free, no card needed. Plans for solo mechanics, small shops and multi-location businesses.',
    images: ['/icons/icon-512x512.png'],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-snippet': -1,
      'max-image-preview': 'large',
      'max-video-preview': -1,
    },
  },
};

export default function PricingLayout({ children }: { children: React.ReactNode }) {
  return <div className="rd1-landing">{children}</div>;
}
