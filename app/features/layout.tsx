import type { Metadata } from 'next';
import '../landing-preview/landing.css';

/**
 * /features is a public marketing page. Its metadata must stay index, follow
 * with its own canonical — before this route existed, /features fell through
 * the proxy gate to /login and inherited that page's noindex, follow tag,
 * which is what Search Console flagged.
 */
export const metadata: Metadata = {
  title: 'Features | RedlineD1 Shop Management Software',
  description:
    'RedlineD1 features: job cards and workflow, digital vehicle inspections, estimates and invoicing, a command center, repair, vehicle and customer intelligence, and multi-location support.',
  metadataBase: new URL('https://www.redlined1.com'),
  alternates: {
    canonical: 'https://www.redlined1.com/features',
  },
  openGraph: {
    type: 'website',
    url: 'https://www.redlined1.com/features',
    title: 'Features | RedlineD1 Shop Management Software',
    description:
      'Job cards, digital inspections, estimates, invoicing and AI repair intelligence in one shop OS.',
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
    title: 'Features | RedlineD1 Shop Management Software',
    description:
      'Job cards, digital inspections, estimates, invoicing and AI repair intelligence in one shop OS.',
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

export default function FeaturesLayout({ children }: { children: React.ReactNode }) {
  return <div className="rd1-landing">{children}</div>;
}
