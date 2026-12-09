import type { Metadata, Viewport } from 'next';
import Script from 'next/script';
import './globals.css';
import { PwaUpdater } from '@/components/PwaUpdater';
import { ConnectionStatus } from '@/components/ConnectionStatus';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // maximumScale was 1, which disables pinch-zoom. It is a common way to stop
  // iOS zooming when an input is focused, but it takes zoom away from everyone
  // — including a technician trying to read a VIN plate in a photo — and fails
  // WCAG 1.4.4. The focus-zoom problem is solved properly by 16px inputs,
  // which the mobile components already use.
  viewportFit: 'cover',
  themeColor: '#dc2626',
};

export const metadata: Metadata = {
  metadataBase: new URL('https://www.redlined1.com'),
  title: 'RedlineD1 — Auto Repair Shop Software',
  description: 'RedlineD1 is the shop management software built for auto repair shops: job cards, digital vehicle inspections, estimates, invoicing and payments in one platform. Free plan available — start a 7-day full trial, no card required.',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'RedlineD1',
  },
  verification: process.env.GOOGLE_SITE_VERIFICATION
    ? { google: process.env.GOOGLE_SITE_VERIFICATION }
    : undefined,
  other: {
    'mobile-web-app-capable': 'yes',
    'apple-mobile-web-app-capable': 'yes',
  },
};

const GA_ID = 'G-9QY4K8MZ1X';

/**
 * `suppressHydrationWarning` sits on <html> because the boot script in <head>
 * DELIBERATELY changes that element before React hydrates.
 *
 * The server renders the element with no `data-theme` — it cannot know the
 * theme, which lives in the visitor's localStorage. The inline script then
 * sets the attribute before first paint, which is the entire reason it is
 * inline rather than an effect. So by hydration time <html> carries an
 * attribute React never rendered, and React reports a mismatch.
 *
 * The mismatch was real but harmless, and the warning was the only casualty:
 * it fired on every single page load, which is how a console stops being worth
 * reading. Silencing it matters mostly so the NEXT hydration warning is
 * visible.
 *
 * Deliberately NOT fixed by rendering `data-theme="light"` server-side. That
 * matches for light users and still mismatches for everyone on dark, so it
 * would trade a warning-on-every-load for a warning-for-dark-users — harder to
 * notice, no more correct — and it would have the server assert a theme it has
 * no way of knowing.
 *
 * Scope is one level deep by design: this suppresses mismatches on <html>'s
 * OWN attributes only, never in <body> or anything the app renders. A real
 * hydration bug inside the tree still reports.
 */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/*
          Which build this page was rendered from, readable without opening
          Settings or reading a network trace.

          A day went into a bug whose whole explanation was a browser running
          months-old JavaScript, and at no point could either the operator or
          an automated test answer "what is this page actually running?".
          A meta tag can be read by a test, by view-source, and by anyone
          helping over a phone call.
        */}
        <meta name="build" content={process.env.NEXT_PUBLIC_BUILD_ID ?? 'dev'} />
        <script dangerouslySetInnerHTML={{ __html: `
          try {
            var t = localStorage.getItem('redlined1-theme');
            // Light is the platform default — only opt into dark explicitly.
            // Anyone who chose dark keeps it; a browser with nothing stored
            // gets light. This runs before first paint, which is why it is an
            // inline script rather than an effect: setting the attribute after
            // React mounts would show the wrong theme for a frame first.
            if (t === 'dark') {
              document.documentElement.setAttribute('data-theme', 'dark');
            } else {
              document.documentElement.setAttribute('data-theme', 'light');
            }
          } catch(e) {}
        `}} />
        {/* Inject Supabase public config at runtime so client bundles don't
            rely on build-time NEXT_PUBLIC_* baking (works around Turbopack cache) */}
        <script dangerouslySetInnerHTML={{ __html: `
          window.__SB_URL__="${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''}";
          window.__SB_KEY__="${process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ''}";
        `}} />
        <link rel="apple-touch-icon" href="/icons/icon-192x192.png" />
        <meta name="theme-color" content="#dc2626" />
      </head>
      <body>
        {children}
        {/* Google Analytics */}
        <Script
          src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`}
          strategy="afterInteractive"
        />
        <Script id="google-analytics" strategy="afterInteractive">
          {`
            window.dataLayer = window.dataLayer || [];
            function gtag(){dataLayer.push(arguments);}
            gtag('js', new Date());
            // An appointment link's path is its secret; keep it out of analytics.
            if (!window.location.pathname.startsWith('/appointment/')) {
              gtag('config', '${GA_ID}', { page_path: window.location.pathname });
            }
          `}
        </Script>
        {/* Registration moved out of an inline script so the worker can be
            registered per build and an available update can be surfaced.
            The old script registered '/sw.js' with no version and no update
            handling, so a tab could run a superseded bundle indefinitely. */}
        <PwaUpdater />
        <ConnectionStatus />
      </body>
    </html>
  );
}
