/**
 * A failed catalogue call must say why, not read as "nothing fits".
 * Found live 2026-12-13: every description search on a confirmed vehicle
 * showed "No matching parts found".
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { AutoPartsApiError } from '../providers/autopartsapi/types';
import { describeCatalogueFailure, catalogueFailureKind } from '../providers/autopartsapi/failure';

describe('describeCatalogueFailure', () => {
  it('names a used-up call limit', () => {
    expect(describeCatalogueFailure(new AutoPartsApiError('rate_limited', 429))).toMatch(/call limit/);
  });

  it('names a rejected key', () => {
    expect(describeCatalogueFailure(new AutoPartsApiError('unauthorized', 401))).toMatch(/rejected our API key/);
  });

  it('names a missing key', () => {
    expect(describeCatalogueFailure(new AutoPartsApiError('no_credentials'))).toMatch(/no API key/);
  });

  it('has a phrase for every kind, and never the raw message', () => {
    for (const kind of ['no_credentials', 'unauthorized', 'not_found', 'rate_limited',
      'provider_error', 'timeout', 'malformed', 'bad_request'] as const) {
      const text = describeCatalogueFailure(new AutoPartsApiError(kind, 400, '/secret/path?key=abc'));
      expect(text).toBeTruthy();
      expect(text).not.toContain('secret');
      expect(text).not.toContain('autopartsapi:');
    }
  });

  it('ignores errors from anything else', () => {
    expect(describeCatalogueFailure(new Error('HTTP_500'))).toBeNull();
    expect(catalogueFailureKind(null)).toBeNull();
  });

  it('recognises the error by name across module copies', () => {
    expect(catalogueFailureKind({ name: 'AutoPartsApiError', kind: 'timeout' })).toBe('timeout');
    expect(catalogueFailureKind({ name: 'AutoPartsApiError', kind: 'made_up' })).toBeNull();
  });
});

describe('the vehicle search failure reaches the screen', () => {
  const ROUTE = readFileSync(join(process.cwd(), 'app/api/parts/search/route.ts'), 'utf8');
  const MODAL = readFileSync(join(process.cwd(), 'features/estimates/PartsSearchModal.tsx'), 'utf8');

  it('the route returns why the vehicle search failed', () => {
    expect(ROUTE).toContain('vehicleOemError = describeCatalogueFailure(err)');
    expect(ROUTE).toMatch(/vehicleOem,\s*vehicleOemError,/);
  });

  it('the modal shows it, and does not also say "No matching parts found"', () => {
    expect(MODAL).toContain('data-testid="vehicle-oem-error"');
    expect(MODAL).toContain("!(vehicleOem?.groups.length ?? 0) && !vehicleOemError");
  });
});
