import { createServerClient } from '@supabase/ssr';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isSeoPagePath } from '@/lib/marketing/publicPaths';

/**
 * An API route must answer with JSON, never a redirect.
 *
 * Redirecting /api/* to /login is meaningless to a caller that expected data:
 * fetch() follows the 307, receives an HTML login page, and `res.json()` throws
 * "Unexpected end of JSON input" — which says nothing about the actual problem.
 * That error appeared twice on 2026-08-03, once in checkout and once when
 * probing /api/ai, and cost real time to trace both times.
 *
 * A status code the client can act on, and a message it can show.
 */
function apiJson(status: number, error: string, detail: string) {
  return NextResponse.json({ error, detail }, { status });
}

/**
 * Paths this proxy does not session-gate.
 *
 * 'Public' means AUTHENTICATED DIFFERENTLY, not open. /api/billing/webhook
 * verifies a provider signature, /api/push/send checks x-push-secret, and
 * /api/v1 authenticates a bearer API key in lib/api/handler.ts — none of them
 * has a cookie session, so this proxy would reject every one before the
 * handler ran.
 *
 * One list, used in both branches below. It was two copies, which is one
 * paste away from a path being public in an outage and gated the rest of the
 * time.
 */
const PUBLIC_PATHS = [
  '/login', '/signup', '/help', '/forgot-password', '/reset-password',
  '/auth/callback', '/landing-preview', '/privacy', '/terms', '/refund-policy',
  '/billing/success', '/billing/canceled', '/contact-sales', '/shop-audit',
  '/pricing', '/features',
  '/shop-owner-demo',
  '/api/billing/webhook', '/api/contact-sales', '/api/shop-audit', '/api/ping', '/api/push/send',
  // Called right after signUp(), before the new user has a session — gated
  // here it answered 401 to every production signup. The route verifies the
  // account itself (fresh, email matches) and sends at most one alert.
  '/api/signup-notify',
  '/api/v1',
  // Trial-tips unsubscribe: opened from an email, often signed out. The HMAC
  // in the link authenticates it (lib/trialTips/unsubscribeToken.ts).
  '/api/trial-tips/unsubscribe',
  // Resend webhooks: verified by signature (lib/trialTips/webhook.ts).
  '/api/webhooks/resend',
  // Meta WhatsApp Cloud API webhook: GET is the verify-token handshake, POST
  // is verified by X-Hub-Signature-256 (lib/whatsapp/webhook.ts).
  '/api/webhooks/whatsapp',
];

/**
 * The customer portal: reached signed out by a shop's customer, authenticated
 * by the bearer token in the link (lib/portal/portalToken.ts). Matched
 * exactly rather than by prefix, so nothing else under /portal or /api/portal
 * — and none of /status or /inspection, whose handlers have not been reviewed
 * for public access — becomes public by accident.
 *
 *   /portal/<one segment>          the page (any segment, so a bad link shows
 *                                  the portal's own "not found", not /login)
 *   /api/portal/estimate-action    approve / decline
 */
const PORTAL_PAGE = /^\/portal\/[^/]+\/?$/;
const PORTAL_API = '/api/portal/estimate-action';

// The appointment reminder link: the same kind of signed-out, token-bearing
// page (lib/appointmentReminders/response.ts), matched just as narrowly.
const APPOINTMENT_PAGE = /^\/appointment\/[^/]+\/?$/;
const APPOINTMENT_API = '/api/appointment-response';

/**
 * The customer inspection link. Same rule as the portal: one path segment,
 * signed out, authenticated by the unguessable token in the handler.
 *
 *   GET|HEAD /inspection/<token>     the report page
 *   GET      /api/inspection-share    read that one inspection
 *   GET|POST /api/inspection-approve  read or submit the customer's decision
 *
 * Staff actions stay behind a session: POST /api/inspection-share (mint or
 * revoke a link) and every method of /api/inspection-email. A prefix match
 * would also open /inspection and /api/inspection-share/anything, so this is
 * exact, like the portal.
 */
const INSPECTION_PAGE = /^\/inspection\/[^/]+\/?$/;
const INSPECTION_SHARE_API = '/api/inspection-share';
const INSPECTION_APPROVE_API = '/api/inspection-approve';

export function isPublicInspectionRequest(pathname: string, method: string): boolean {
  const m = method.toUpperCase();
  if (INSPECTION_PAGE.test(pathname)) return m === 'GET' || m === 'HEAD';
  if (pathname === INSPECTION_SHARE_API) return m === 'GET';
  if (pathname === INSPECTION_APPROVE_API) return m === 'GET' || m === 'POST';
  return false;
}

export function isCustomerPortalPath(pathname: string): boolean {
  return PORTAL_PAGE.test(pathname) || pathname === PORTAL_API
    || APPOINTMENT_PAGE.test(pathname) || pathname === APPOINTMENT_API;
}

/** Token-bearing, per-customer responses: never cached, never leaked onward. */
function withPortalHeaders(res: NextResponse): NextResponse {
  res.headers.set('Cache-Control', 'private, no-store');
  res.headers.set('Referrer-Policy', 'no-referrer');
  res.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return res;
}

export async function proxy(request: NextRequest) {
  // Static marketing content has no shop data and needs no session lookup.
  if (isSeoPagePath(request.nextUrl.pathname)) {
    return NextResponse.next();
  }
  // Customer portal: no staff session involved, in either direction. Answered
  // before any session handling so a staff cookie is neither required nor
  // refreshed here.
  if (isCustomerPortalPath(request.nextUrl.pathname)
    || isPublicInspectionRequest(request.nextUrl.pathname, request.method)) {
    return withPortalHeaders(NextResponse.next());
  }

  const response = NextResponse.next();

  // Route handlers only. Pages still redirect, which is right for a browser.
  const isApiRoute = request.nextUrl.pathname.startsWith('/api/');

  // A note on the public list below: /api/push/send sits there beside
  // /api/billing/webhook for the same reason. Both are called by a machine —
  // Supabase's database webhook and the payment provider — so there is no
  // session to check and this proxy would reject them before the handler ran.
  // Observed exactly that: the webhook fired, and net._http_response recorded
  // 401 "Your session has expired", which is this file's message, not the
  // route's.
  //
  // Neither endpoint is actually unauthenticated. Each verifies a shared
  // secret itself — x-push-secret here — so being listed as public means
  // "authenticated differently", not "open".

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  // If Supabase env vars are not yet available, redirect unauthenticated
  // users to login rather than crashing the handler.
  if (!supabaseUrl || !supabaseKey) {
    const publicPaths = PUBLIC_PATHS;
    const isPublic = publicPaths.some(p => request.nextUrl.pathname.startsWith(p));
    if (!isPublic) {
      // 503, not 401: the caller's credentials are not the problem — the server
      // is misconfigured. Sending 401 here would have a client uselessly
      // re-authenticating against an outage it cannot fix.
      if (isApiRoute) {
        return apiJson(503, 'Service unavailable', 'The server is not fully configured. Please try again shortly.');
      }
      return NextResponse.redirect(new URL('/login', request.url));
    }
    return response;
  }

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
      },
    },
  });

  const { data: { session } } = await supabase.auth.getSession();

  const publicPaths = PUBLIC_PATHS;
  const isPublic = publicPaths.some(p => request.nextUrl.pathname.startsWith(p));
  const isRoot = request.nextUrl.pathname === '/';

  // PKCE invite/recovery: Supabase sometimes redirects to site root with ?code=XXX.
  // Only intercept if the current path is NOT already /auth/callback — otherwise we'd
  // redirect /auth/callback?code=XXX to itself, causing ERR_TOO_MANY_REDIRECTS.
  const code = request.nextUrl.searchParams.get('code');
  if (code && !session && !request.nextUrl.pathname.startsWith('/auth/callback')) {
    const callbackUrl = new URL('/auth/callback', request.url);
    callbackUrl.searchParams.set('code', code);
    return NextResponse.redirect(callbackUrl);
  }

  if (!session && isRoot) {
    return NextResponse.rewrite(new URL('/landing-preview', request.url));
  }

  if (!session && !isPublic) {
    if (isApiRoute) {
      return apiJson(401, 'Unauthorized', 'Your session has expired. Reload the page and sign in again.');
    }
    return NextResponse.redirect(new URL('/login', request.url));
  }

  if (session && request.nextUrl.pathname === '/login') {
    return NextResponse.redirect(new URL('/', request.url));
  }

  return response;
}

export const config = {
  /**
   * The exclusions covered images and fonts but not .json, .js, .txt or .xml,
   * so four files that must be reachable without a session were being
   * redirected to /login:
   *
   *   /manifest.json   an install prompt cannot read it, so the app has never
   *                    been installable
   *   /sw.js           the worker script itself, so no service worker has ever
   *                    registered — every caching and update mechanism in this
   *                    codebase has been inert
   *   /robots.txt      crawlers received a redirect to a login page
   *   /sitemap.xml     the same
   *
   * These are public by nature: the manifest and worker are fetched by the
   * browser before any session exists, and neither carries tenant data.
   */
  matcher: ['/((?!_next/static|_next/image|favicon.ico|manifest.json|sw.js|robots.txt|sitemap.xml|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|woff2?|ttf|otf)).*)'],
};
