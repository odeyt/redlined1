/**
 * A catalogue failure, in words a shop can act on.
 *
 * Found live on 2026-12-13: a description search on a confirmed vehicle showed
 * "No matching parts found" for every query. The vehicle-specific catalogue
 * call was failing, and the route swallowed the error, so nobody could tell
 * "nothing fits" from "the catalogue did not answer". The main search said only
 * "Unavailable." because the generic wording did not know this provider's
 * error kinds.
 *
 * Fixed phrases only. The error's own message can carry a path, and never
 * reaches the screen.
 */
import { AutoPartsApiError, type AutoPartsErrorKind } from './types';

const PHRASE: Record<AutoPartsErrorKind, string> = {
  no_credentials: 'The parts catalogue is not set up on this server (no API key).',
  unauthorized: 'The parts catalogue rejected our API key. The key may be wrong, or the plan may have lapsed.',
  rate_limited: "The parts catalogue's call limit has been reached. Try again later, or raise the plan.",
  timeout: 'The parts catalogue took too long to answer. Try again.',
  provider_error: 'The parts catalogue is temporarily unavailable. Try again later.',
  not_found: 'The parts catalogue could not answer this search.',
  malformed: 'The parts catalogue sent an answer we could not read.',
  bad_request: 'The parts catalogue refused this search.',
};

/** The error kind, or null when the error did not come from this provider. */
export function catalogueFailureKind(err: unknown): AutoPartsErrorKind | null {
  if (err instanceof AutoPartsApiError) return err.kind;
  // Errors can cross module copies in tests and bundling; match by name too.
  const e = err as { name?: unknown; kind?: unknown } | null;
  if (e && e.name === 'AutoPartsApiError' && typeof e.kind === 'string' && e.kind in PHRASE) {
    return e.kind as AutoPartsErrorKind;
  }
  return null;
}

/** A sentence for the screen, or null when the error is not a catalogue error. */
export function describeCatalogueFailure(err: unknown): string | null {
  const kind = catalogueFailureKind(err);
  return kind ? PHRASE[kind] : null;
}
