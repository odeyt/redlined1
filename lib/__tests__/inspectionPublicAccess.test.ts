/**
 * Signed-out customers can open an inspection link. Staff routes stay gated.
 */
import { NextRequest } from 'next/server';
import { isCustomerPortalPath, isPublicInspectionRequest, proxy } from '../../proxy';

const createServerClient = jest.fn();

jest.mock('@supabase/ssr', () => ({
  createServerClient: (...args: unknown[]) => createServerClient(...args),
}));

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test-not-a-secret';
  createServerClient.mockReset();
  createServerClient.mockReturnValue({
    auth: { getSession: async () => ({ data: { session: null } }) },
  });
});

describe('inspection link predicate', () => {
  it('opens the report page and the token read and approval routes', () => {
    expect(isPublicInspectionRequest('/inspection/abc', 'GET')).toBe(true);
    expect(isPublicInspectionRequest('/inspection/abc/', 'HEAD')).toBe(true);
    expect(isPublicInspectionRequest('/api/inspection-share', 'GET')).toBe(true);
    expect(isPublicInspectionRequest('/api/inspection-approve', 'GET')).toBe(true);
    expect(isPublicInspectionRequest('/api/inspection-approve', 'POST')).toBe(true);
  });

  it('keeps staff actions and look-alike paths gated', () => {
    for (const [path, method] of [
      ['/inspection', 'GET'],
      ['/inspection/', 'GET'],
      ['/inspection/abc/extra', 'GET'],
      ['/inspections/abc', 'GET'],
      ['/inspection/abc', 'POST'],
      ['/api/inspection-share', 'POST'],
      ['/api/inspection-share', 'PUT'],
      ['/api/inspection-share/', 'GET'],
      ['/api/inspection-share/extra', 'GET'],
      ['/api/inspection-approve', 'PUT'],
      ['/api/inspection-approve/', 'POST'],
      ['/api/inspection-email', 'GET'],
      ['/api/inspection-email', 'POST'],
      ['/api/inspection-approve-extra', 'GET'],
    ] as const) {
      expect([method, path, isPublicInspectionRequest(path, method)]).toEqual([method, path, false]);
    }
  });

  it('does not treat the inspection link as a portal path or a public prefix', () => {
    expect(isCustomerPortalPath('/inspection/abc')).toBe(false);
    expect(isCustomerPortalPath('/api/inspection-share')).toBe(false);
    expect(isCustomerPortalPath('/api/inspection-approve')).toBe(false);
  });
});

describe('proxy session gate', () => {
  it('answers the customer inspection paths before a session lookup', async () => {
    const page = await proxy(new NextRequest('http://localhost/inspection/token'));
    const share = await proxy(new NextRequest('http://localhost/api/inspection-share?token=token'));
    const approveGet = await proxy(new NextRequest('http://localhost/api/inspection-approve?token=token'));
    const approvePost = await proxy(new NextRequest('http://localhost/api/inspection-approve', { method: 'POST' }));
    for (const res of [page, share, approveGet, approvePost]) {
      expect(res.status).toBe(200);
      expect(res.headers.get('location')).toBeNull();
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    }
    expect(createServerClient).not.toHaveBeenCalled();
  });

  it('still requires a session to mint a link or email the report', async () => {
    const mint = await proxy(new NextRequest('http://localhost/api/inspection-share', { method: 'POST' }));
    const email = await proxy(new NextRequest('http://localhost/api/inspection-email', { method: 'POST' }));
    const page = await proxy(new NextRequest('http://localhost/inspection/token/extra'));
    expect(mint.status).toBe(401);
    expect(email.status).toBe(401);
    expect(page.status).toBe(307);
    expect(page.headers.get('location')).toContain('/login');
    expect(createServerClient).toHaveBeenCalled();
  });
});
