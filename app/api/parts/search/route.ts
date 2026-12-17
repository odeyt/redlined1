import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { logger } from '@/lib/logger';
import { searchAllProviders } from '@/lib/parts/partsService';
import { getAllProviderHealth, anyProviderEnabled } from '@/lib/parts/providerRegistry';
import { rankParts } from '@/lib/parts/recommendation';
import { resolveProviderVehicle } from '@/lib/parts/vehicleResolution/resolver';
import { readMapping, writeMapping } from '@/lib/parts/vehicleResolution/mappingStore';
import { searchOemNumbersForVehicle } from '@/lib/parts/vehicleFirst/search';
import { vehicleFirstTarget } from '@/lib/parts/vehicleFirst/gate';
import { loadCanonicalVehicle } from '@/lib/parts/vehicleResolution/loadVehicle';
import { readableShopIds } from '@/lib/shops/mirrorScope';
import { canSeePartCost } from '@/lib/auth/capabilities';
import { stripPartCost } from '@/lib/parts/costVisibility';
import { catalogueFailureKind, describeCatalogueFailure } from '@/lib/parts/providers/autopartsapi/failure';

/**
 * POST /api/parts/search — the only way the browser reaches a provider.
 *
 * Provider credentials live on this side of the wire and never cross it. The
 * client sends a query and vehicle context; it gets back normalised, ranked,
 * already-sanitised results.
 *
 * ## Authorisation
 *
 * Two checks, both required. An authenticated user is not enough: membership
 * of the shop being searched on behalf of is verified against `shop_users`,
 * matching the pattern the feature-flags and AI routes already use. Source
 * cost is wholesale pricing, so who may see it is a real question. A role that
 * may not see cost (technicians; advisors see it, owner decision 2026-12-18) gets
 * results with every price and listing link removed HERE, not hidden in the
 * browser. The role is also returned so the UI can explain why.
 *
 * ## Availability is not an error
 *
 * With no provider configured this returns 200 with an empty result set and a
 * provider list explaining why. It never returns 5xx for "eBay is off",
 * because the modal must open and manual entry must remain available.
 */

// Bounded, because this string reaches a third-party URL. Long queries are
// also useless to a search API and are the cheap way to burn a rate limit.
const SearchSchema = z.object({
  query: z.string().trim().min(2).max(120),
  shopId: z.string().uuid(),
  /** RedlineD1's vehicle id, when the estimate names a real vehicle record. */
  vehicleId: z.string().uuid().optional(),
  vin: z.string().trim().max(32).optional(),
  year: z.number().int().min(1900).max(2100).optional(),
  make: z.string().trim().max(60).optional(),
  model: z.string().trim().max(60).optional(),
  trim: z.string().trim().max(60).optional(),
  engine: z.string().trim().max(60).optional(),
  oemNumber: z.string().trim().max(60).optional(),
  manufacturerPartNumber: z.string().trim().max(60).optional(),
  currency: z.string().trim().max(8).optional(),
  country: z.string().trim().max(8).optional(),
  bypassCache: z.boolean().optional(),
}).strict();

/**
 * Per-user, per-instance rate limit.
 *
 * Honest about what it is: serverless instances are separate, so this is a
 * brake rather than a global quota. The public API's `api_rate_limit_hit` RPC
 * is keyed on an api_keys row and does not apply to a cookie session. It is
 * still worth having — it stops one stuck client hammering a provider — and
 * the real backstop is that providers are called at most once per cache key.
 */
const RATE_LIMIT = 30;
const RATE_WINDOW_MS = 60_000;
const hits = new Map<string, { count: number; windowStart: number }>();

function rateLimited(userId: string, now = Date.now()): boolean {
  const entry = hits.get(userId);
  if (!entry || now - entry.windowStart >= RATE_WINDOW_MS) {
    hits.set(userId, { count: 1, windowStart: now });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT;
}

/**
 * A VIN identifies a vehicle and, through it, a customer. There is no existing
 * masking helper in this codebase, so one is defined here and the full VIN is
 * never logged — only the last four, which is what a person recognises without
 * the value being re-identifiable on its own.
 */
function maskVin(vin?: string): string | undefined {
  if (!vin) return undefined;
  const v = vin.trim();
  if (v.length <= 4) return '****';
  return '*'.repeat(Math.max(0, v.length - 4)) + v.slice(-4);
}

async function getAuthContext(req: NextRequest, shopId: string) {
  const cookieStore = await cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } },
  );

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  // Membership of THIS shop, not merely a valid session. Without it any signed
  // in user could search on behalf of any shop id they typed.
  const { data: row } = await supabase
    .from('shop_users')
    .select('role')
    .eq('user_id', user.id)
    .eq('shop_id', shopId)
    .maybeSingle();

  if (!row) return null;
  return { userId: user.id, role: (row as { role?: string }).role ?? '' };
}

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsed = SearchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid search request.', issues: parsed.error.issues.map(i => i.path.join('.')) },
      { status: 422 },
    );
  }
  const input = parsed.data;

  const auth = await getAuthContext(req, input.shopId);
  if (!auth) {
    // 404-style opacity is unnecessary here — the caller supplied the shop id —
    // but the message deliberately does not distinguish "not signed in" from
    // "not a member of that shop".
    return NextResponse.json({ error: 'Not authorised for this shop.' }, { status: 403 });
  }

  if (rateLimited(auth.userId)) {
    return NextResponse.json(
      { error: 'Too many searches. Wait a moment and try again.' },
      { status: 429 },
    );
  }

  // Vehicle context, never the VIN itself, and never the customer.
  logger.info('parts_search_started', {
    shopId: input.shopId,
    provider: 'all',
    hasVehicle: Boolean(input.year && input.make && input.model),
    vin: maskVin(input.vin),
  });

  if (!anyProviderEnabled()) {
    logger.info('parts_provider_unavailable', { shopId: input.shopId, reason: 'none_enabled' });
    return NextResponse.json({
      results: [],
      providers: getAllProviderHealth(),
      outcomes: [],
      searchedAt: new Date().toISOString(),
      role: auth.role,
    });
  }

  try {
    const response = await searchAllProviders(
      {
        // Carried so provider calls are attributed in usage accounting.
        shopId: input.shopId,
        query: input.query,
        vin: input.vin,
        year: input.year,
        make: input.make,
        model: input.model,
        trim: input.trim,
        engine: input.engine,
        oemNumber: input.oemNumber,
        manufacturerPartNumber: input.manufacturerPartNumber,
        currency: input.currency,
        country: input.country,
      },
      { bypassCache: input.bypassCache },
    );

    // The vehicle's marque decides which rows may carry a badge. A catalogue
    // row filed under another marque stays in the list — it is a candidate —
    // but it is not endorsed.
    /**
     * Resolve the estimate's vehicle to a catalogue variant.
     *
     * Deliberately AFTER the parts search and deliberately non-fatal: a
     * failure here costs the fitment claim, never the search. The technician
     * still gets their parts list.
     *
     * The persisted mapping is consulted first, so the manufacturer, model and
     * variant endpoints are hit once per vehicle rather than once per search —
     * the difference between four searches on one car spending three calls
     * and spending twelve.
     */
    let vehicleResolution: unknown;
    let resolvedProviderVehicleId: number | undefined;
    if (input.vehicleId && input.make && input.model) {
      try {
        /**
         * Read from the database, NOT from the request body, and across the
         * caller's whole read scope rather than one shop.
         *
         * The body carries what the estimate form holds — no `transmission`,
         * no `fuelType` — and the fingerprint covers both. Resolving against
         * the partial object produced a fingerprint the confirm route could
         * never reproduce, so every technician confirming a variant got 409
         * VEHICLE_CHANGED. On this shop's data that was 95 of 115 vehicles.
         * It also means the fields that decide a fitment claim are no longer
         * taken from the browser.
         *
         * The scope is the second half of the same lesson. The picker lists
         * vehicles with `getShopIds()`, so on a mirrored account it offers
         * cars from either branch; scoping this read to the single `shopId`
         * in the body refused a car the technician had been shown a moment
         * earlier. Derived server-side from `shop_mirrors` — the request body
         * has no say in how wide it is.
         */
        const scope = await readableShopIds(auth.userId, input.shopId);
        const canonical = await loadCanonicalVehicle(scope, input.vehicleId);

        /**
         * Genuinely another tenant's vehicle — no mirror link, or a link this
         * user is not on both sides of.
         *
         * Refusing to resolve it is correct: a shop must not learn about
         * another shop's vehicle. What was wrong was throwing, because the
         * outer catch swallowed it, `vehicleResolution` stayed undefined, no
         * banner rendered, and the technician was left reading "No matching
         * parts found" for a car that was really there. Reported on a real
         * multi-location estimate, and the same misleading silence
         * M-PARTS2C.1 removed elsewhere.
         *
         * Now that mirroring is followed, the common cause of this branch is
         * gone and what remains is a genuine permissions boundary — so the
         * message no longer suggests switching location, which would not have
         * helped and, for a vehicle in an unmirrored tenant, would have hinted
         * that the record exists somewhere.
         */
        if (!canonical) {
          logger.warn('parts_vehicle_not_in_shop', { shopId: input.shopId });
          vehicleResolution = {
            status: 'not_found',
            reasonCode: 'vehicle_not_in_shop',
            reason: 'This vehicle is not available to your shop, so parts cannot be '
              + 'matched to it. Attach a vehicle belonging to this shop.',
            fingerprint: '',
            vehicleId: input.vehicleId,
          };
        } else {

        /**
         * Keyed to the shop that OWNS the vehicle, not the one searching.
         *
         * Both branches of a mirrored account share one mapping per car, so a
         * variant confirmed at one location is honoured at the other and the
         * catalogue lookups behind it are paid for once. `writeMapping` would
         * refuse the active shop outright for a mirrored vehicle, which would
         * have meant re-resolving on every single search.
         */
        const ownerShopId = canonical.ownerShopId;
        const existingMapping = await readMapping(ownerShopId, input.vehicleId);
        const outcome = await resolveProviderVehicle(canonical.vehicle, {
          // Accounting, not tenancy: the shop that made the request is the one
          // whose budget the upstream calls belong to.
          shopId: input.shopId,
          existingMapping,
        });

        // Store what was resolved so the next search reuses it. A technician
        // confirmation is never overwritten by a weaker computed result.
        const alreadyConfirmed = Boolean(existingMapping?.confirmed_by_user_id);
        if (!alreadyConfirmed && outcome.externalCalls > 0) {
          await writeMapping({
            shopId: ownerShopId,
            vehicleId: input.vehicleId,
            resolution: outcome.resolution,
          });
        }

        resolvedProviderVehicleId = vehicleFirstTarget(input, outcome.resolution);

        vehicleResolution = {
          status: outcome.resolution.resolutionStatus,
          /**
           * Carried so the client can distinguish WHY resolution stopped.
           * `model_ambiguous` in particular needs its own screen: several
           * catalogue series match, so there are no modification candidates
           * to choose between and the variant chooser cannot help.
           */
          reasonCode: outcome.reasonCode,
          reason: outcome.resolution.evidence.at(-1)?.detail ?? '',
          fingerprint: outcome.resolution.fingerprint,
          vehicleId: input.vehicleId,
          candidates: outcome.candidates,
          // The series choice, when the model step could not decide. Without
          // these the technician sees the problem stated and no way to fix it.
          modelCandidates: outcome.modelCandidates,
          manufacturerName: outcome.resolution.manufacturerName,
          modelName: outcome.resolution.modelName,
          modificationDescription: outcome.resolution.modificationDescription,
          confirmedByTechnician: alreadyConfirmed,
        };
        }
      } catch (err) {
        // Non-fatal by design. The parts list is still worth returning, and the
        // fitment fields already default to unverified. The kind is logged so
        // a used-up limit or a rejected key can be told apart in the logs.
        logger.warn('parts_vehicle_resolution_failed', {
          shopId: input.shopId, kind: catalogueFailureKind(err) ?? 'other',
        });
      }
    }

    /**
     * Vehicle-first discovery. The gate that decides whether this runs at all
     * lives in `vehicleFirstTarget`, which returns the id to scope by.
     *
     * Non-fatal, like resolution: a failure here costs the vehicle-specific
     * results, never the search.
     */
    let vehicleOem: unknown;
    /**
     * Why the vehicle search failed, when it did. Shown on screen: swallowing
     * it made a failed catalogue call read as "No matching parts found"
     * (found live, 2026-12-13).
     */
    let vehicleOemError: string | undefined;

    if (resolvedProviderVehicleId) {
      try {
        const vf = await searchOemNumbersForVehicle({
          shopId: input.shopId,
          providerVehicleId: resolvedProviderVehicleId,
          query: input.query,
        });
        /**
         * Returned SEPARATELY from `results`, never merged into them.
         *
         * These are OEM numbers, not offers: no brand, no price, no
         * availability. Putting them in the results list made 186
         * indistinguishable cards with a "Select this part" button, which a
         * technician could only press at random. They are a different kind of
         * answer and they are presented as one.
         */
        vehicleOem = vf.groups.length ? {
          groups: vf.groups,
          totalOemNumbers: vf.totalOemNumbers,
        } : undefined;
      } catch (err) {
        logger.warn('parts_vehicle_first_search_failed', {
          shopId: input.shopId, kind: catalogueFailureKind(err) ?? 'other',
        });
        vehicleOemError = describeCatalogueFailure(err)
          ?? 'The vehicle-specific catalogue search failed. Try again later.';
      }
    }

    const scored = rankParts(response.results, { vehicleMake: input.make });

    logger.info('parts_search_completed', {
      shopId: input.shopId,
      resultCount: scored.length,
      providers: response.outcomes.map(o => `${o.provider}:${o.ok ? o.count : 'fail'}`).join(','),
    });

    const showCost = canSeePartCost(auth.role);
    return NextResponse.json({
      results: scored.map(s => {
        const row = { ...s.part, recommendation: s.recommendation };
        return showCost ? row : stripPartCost(row);
      }),
      providers: response.providers,
      outcomes: response.outcomes,
      searchedAt: response.searchedAt,
      role: auth.role,
      vehicleResolution,
      vehicleOem,
      vehicleOemError,
    });
  } catch (err) {
    // Reaching here means the orchestrator itself failed, not a provider —
    // allSettled already absorbs those. Still a 200-shaped failure for the
    // client to render, because a broken search must not break the estimate.
    logger.error('parts_search_failed', {
      shopId: input.shopId,
      reason: err instanceof Error ? err.message : 'unknown',
    });
    return NextResponse.json(
      {
        results: [],
        providers: getAllProviderHealth(),
        outcomes: [],
        searchedAt: new Date().toISOString(),
        role: auth.role,
        error: 'Parts search is temporarily unavailable. You can still add the part manually.',
      },
      { status: 200 },
    );
  }
}
