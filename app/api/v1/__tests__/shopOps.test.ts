/**
 * The Hermes bot's key, end to end through withApi
 * (docs/api/hermes-integration-audit.md):
 *
 *   (a) it cannot move an estimate or invoice out of Draft,
 *   (b) it cannot reach another shop,
 *   (c) a duplicate VIN or phone returns the record that already exists,
 *   (d) `tax_rate: 0` beats the shop's default tax,
 *   (e) its flag stops every write it has, including unflagged endpoints.
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { hashApiKey } from '@/lib/api/principal';
import { SCOPE_PRESETS } from '@/lib/api/keyCatalog';
import { capabilitiesForScopes } from '@/lib/api/scopes';
import { phoneKey, plateKey } from '@/lib/api/duplicates';
import { createFakeDb } from './fakeDb';

const fake = createFakeDb();
jest.mock('@/lib/supabaseServer', () => ({ getAdminDb: () => fake }));
jest.mock('@/lib/observability/alerts', () => ({ alertException: jest.fn() }));

const ORG = 'org-1';
const SHOP = '90b72748-bf01-4456-999f-f4ba48091606';
const OTHER = 'shop-other';
const HERMES = 'rl_live_' + '1'.repeat(32);
const HERMES_READ = 'rl_live_' + '2'.repeat(32);
const CRM = 'rl_live_' + '3'.repeat(32);

const CUST = 'C-1001';
const FOREIGN_CUST = 'C-9001';
const CAR = '77777777-7777-4777-8777-777777777777';
const FOREIGN_CAR = '88888888-8888-4888-8888-888888888888';
const DRAFT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const APPROVED = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const FOREIGN_EST = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const VIN = 'MR0HA3CD100000001';

const line = { type: 'parts', description: 'Front brake pads (new)', lao_description: 'ຜ້າເບຣກໜ້າ', qty: 1, rate: 1800 };

function flags(shopOps: boolean, documents = true) {
  fake.tables.feature_flags = [
    { flag_key: 'api_v1_documents', scope: 'global', enabled: documents },
    { flag_key: 'api_v1_shop_ops', scope: 'shop', shop_id: SHOP, enabled: shopOps },
  ];
}

beforeEach(() => {
  fake.reset();
  const t = fake.tables;
  const key = (id: string, secret: string, scopes: readonly string[]) =>
    ({ id, name: id, organization_id: ORG, shop_id: SHOP, revoked_at: null, key_hash: hashApiKey(secret), scopes: [...scopes] });
  t.api_keys = [
    key('HERMES-D1', HERMES, SCOPE_PRESETS.hermes),
    key('HERMES-READ', HERMES_READ, SCOPE_PRESETS.hermes_read_only),
    key('CRM', CRM, SCOPE_PRESETS.draft_writer),
  ];
  t.shops = [{ id: SHOP, name: 'Location 2', organization_id: ORG }, { id: OTHER, name: 'Other', organization_id: 'org-2' }];
  t.shop_settings = [{ shop_id: SHOP, default_tax_rate: 0.08 }];
  t.customers = [
    { id: CUST, shop_id: SHOP, name: 'Somchai', phone: '+856 20 5555 1234', email: '', type: 'Individual', address: '', tags: [], follow_up: '' },
    { id: FOREIGN_CUST, shop_id: OTHER, name: 'Theirs', phone: '020 7777 8888' },
  ];
  t.vehicles = [
    { id: CAR, shop_id: SHOP, customer_id: CUST, label: '2019 Toyota Hilux', vin: VIN, plate: 'ກຂ 4569' },
    { id: FOREIGN_CAR, shop_id: OTHER, customer_id: FOREIGN_CUST, label: 'Theirs', vin: 'FOREIGNVIN0000001', plate: '1111' },
  ];
  t.estimates = [
    { id: DRAFT, shop_id: SHOP, estimate_number: 'EST-0007', status: 'Draft', customer_id: CUST, customer_name: 'Somchai', vehicle: 'Hilux', currency: 'THB', discount: 0, tax_rate: 0.08, lines: [], notes: '' },
    { id: APPROVED, shop_id: SHOP, estimate_number: 'EST-0006', status: 'Approved', customer_id: CUST, customer_name: 'Somchai', vehicle: 'Hilux', currency: 'THB', discount: 0, tax_rate: 0, lines: [], notes: '' },
    { id: FOREIGN_EST, shop_id: OTHER, estimate_number: 'EST-0001', status: 'Draft', customer_name: 'Theirs', currency: 'USD', lines: [] },
  ];
  t.invoices = [
    { number: 'INV-0050', shop_id: SHOP, status: 'Draft', customer: 'Somchai', customer_id: CUST, currency: 'LAK', lines: [], tax_rate: 0.08 },
    { number: 'INV-0060', shop_id: OTHER, status: 'Draft', customer: 'Theirs', currency: 'USD', lines: [] },
  ];
  t.job_cards = [
    { id: 'JC-1', shop_id: SHOP, customer: 'Somchai', vehicle: '2019 Toyota Hilux', status: 'Booked', check_in_date: '2026-12-11T02:00:00Z', labor_hours: 3, parts_total: 999 },
    { id: 'JC-9', shop_id: OTHER, customer: 'Theirs', vehicle: 'x', status: 'Booked', check_in_date: '2026-12-11T02:00:00Z' },
  ];
  t.closed_jobs = [{ id: 'JC-0', shop_id: SHOP, customer: 'Noy', vehicle: 'Vios', status: 'Closed', check_in_date: '2026-12-01T02:00:00Z', closed_date: '2026-12-10T02:00:00Z' }];
  t.repair_orders = [
    { id: 'ro-1', shop_id: SHOP, ro_number: 'RO-00001', status: 'In Progress', customer_name: 'Somchai', vehicle: 'Hilux', labor_rate: 777, parts: [{ unitCost: 555 }], flat_rate_cost: 333, opened_date: '2026-12-11T02:00:00Z', created_at: '2026-12-11' },
    { id: 'ro-2', shop_id: SHOP, ro_number: 'RO-00002', status: 'Complete', customer_name: 'Noy', vehicle: 'Vios', opened_date: '2026-12-01T02:00:00Z', closed_date: '2026-12-11T05:00:00Z', created_at: '2026-12-01' },
    { id: 'ro-9', shop_id: OTHER, ro_number: 'RO-00009', status: 'Open', customer_name: 'Theirs', vehicle: 'x', created_at: '2026-12-11' },
  ];
  t.payments = [
    { id: 'p-1', shop_id: SHOP, invoice_number: 'INV-0050', customer_name: 'Somchai', amount: 250000, currency: 'LAK', method: 'Cash', payment_date: '2026-12-11T04:00:00Z', entry_type: 'payment', notes: 'private note' },
    { id: 'p-9', shop_id: OTHER, customer_name: 'Theirs', amount: 1, currency: 'USD', payment_date: '2026-12-11T04:00:00Z' },
  ];
  flags(true);
});

/* eslint-disable @typescript-eslint/no-require-imports */
const R = {
  customers: () => require('../customers/route'),
  vehicles: () => require('../vehicles/route'),
  vehicle: () => require('../vehicles/[id]/route'),
  estimates: () => require('../estimates/route'),
  estimate: () => require('../estimates/[id]/route'),
  convert: () => require('../estimates/[id]/convert-to-invoice/route'),
  invoices: () => require('../invoices/route'),
  invoice: () => require('../invoices/[number]/route'),
  jobCards: () => require('../job-cards/route'),
  jobCard: () => require('../job-cards/[id]/route'),
  repairOrders: () => require('../repair-orders/route'),
  payments: () => require('../payments/route'),
  me: () => require('../me/route'),
};
/* eslint-enable @typescript-eslint/no-require-imports */

let n = 0;
async function call(handler: (r: Request) => Promise<Response>, method: string, path: string, body?: unknown, key = HERMES) {
  const res = await handler(new Request(`https://x.test/api/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'idempotency-key': `k-${++n}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }));
  return { status: res.status, json: await res.json() };
}

describe('(a) drafts only', () => {
  it.each(['sent', 'approved', 'Approved', 'paid', 'void'])('refuses status %s on estimates and invoices', async status => {
    expect((await call(R.estimate().PATCH, 'PATCH', `/estimates/${DRAFT}`, { status })).status).toBe(422);
    expect((await call(R.invoice().PATCH, 'PATCH', '/invoices/INV-0050', { status })).status).toBe(422);
    expect((await call(R.estimates().POST, 'POST', '/estimates', { customer_id: CUST, lines: [line], status })).status).toBe(422);
    expect((await call(R.invoices().POST, 'POST', '/invoices', { customer_id: CUST, lines: [line], status })).status).toBe(422);
    expect(fake.tables.estimates[0].status).toBe('Draft');
    expect(fake.tables.invoices[0].status).toBe('Draft');
  });

  it('refuses to convert an approved estimate, even with both write scopes', async () => {
    const r = await call(R.convert().POST, 'POST', `/estimates/${APPROVED}/convert-to-invoice`, {});
    expect(r.status).toBe(403);
    expect(r.json.error.code).toBe('FORBIDDEN');
    expect(fake.tables.estimates[1].status).toBe('Approved');
    expect(fake.tables.invoices).toHaveLength(2);
  });

  it('still lets the CRM key convert', async () => {
    expect((await call(R.convert().POST, 'POST', `/estimates/${APPROVED}/convert-to-invoice`, {}, CRM)).status).toBe(201);
  });

  it('refuses to edit an estimate that is no longer a draft', async () => {
    const r = await call(R.estimate().PATCH, 'PATCH', `/estimates/${APPROVED}`, { notes: 'x' });
    expect(r.status).toBe(409);
    expect(r.json.error.details.code).toBe('NOT_DRAFT');
  });

  it('holds no capability that sends, pays, reverses, archives or deletes', () => {
    const caps = capabilitiesForScopes([...SCOPE_PRESETS.hermes]);
    for (const c of ['payments.record', 'payments.reverse', 'customers.archive', 'repair_orders.manage']) {
      expect(caps).not.toContain(c);
    }
    expect(capabilitiesForScopes([...SCOPE_PRESETS.hermes_read_only]).filter(c => c.endsWith('.manage'))).toEqual([]);
  });

  it('the new routes only read, apart from opening a job card', () => {
    expect(Object.keys(R.payments())).toEqual(['GET']);
    expect(Object.keys(R.repairOrders())).toEqual(['GET']);
    expect(Object.keys(R.jobCard())).toEqual(['GET']);
    expect(Object.keys(R.jobCards()).sort()).toEqual(['GET', 'POST']);
  });
});

describe('(b) one shop', () => {
  it('lists only its own records', async () => {
    for (const [route, path] of [['jobCards', '/job-cards'], ['repairOrders', '/repair-orders'], ['payments', '/payments'],
      ['vehicles', '/vehicles'], ['customers', '/customers']] as const) {
      const r = await call(R[route]().GET, 'GET', path);
      expect(r.status).toBe(200);
      expect(r.json.data.length).toBeGreaterThan(0);
      expect(JSON.stringify(r.json)).not.toContain('Theirs');
    }
  });

  it("answers 404 for another shop's job card, vehicle, estimate and invoice", async () => {
    expect((await call(R.jobCard().GET, 'GET', '/job-cards/JC-9')).status).toBe(404);
    expect((await call(R.vehicle().GET, 'GET', `/vehicles/${FOREIGN_CAR}`)).status).toBe(404);
    expect((await call(R.estimate().GET, 'GET', `/estimates/${FOREIGN_EST}`)).status).toBe(404);
    expect((await call(R.estimate().PATCH, 'PATCH', `/estimates/${FOREIGN_EST}`, { notes: 'x' })).status).toBe(404);
    expect((await call(R.invoice().PATCH, 'PATCH', '/invoices/INV-0060', { notes: 'x' })).status).toBe(404);
  });

  it("refuses a job card for another shop's customer or car", async () => {
    expect((await call(R.jobCards().POST, 'POST', '/job-cards', { customer_id: FOREIGN_CUST, vehicle_id: FOREIGN_CAR, concern: 'x' })).status).toBe(404);
    expect((await call(R.jobCards().POST, 'POST', '/job-cards', { customer_id: CUST, vehicle_id: FOREIGN_CAR, concern: 'x' })).status).toBe(404);
    expect(fake.tables.job_cards).toHaveLength(2);
  });

  it('never takes a shop from the body', async () => {
    const r = await call(R.jobCards().POST, 'POST', '/job-cards', { customer_id: CUST, vehicle_id: CAR, concern: 'x', shop_id: OTHER });
    expect(r.status).toBe(422);
  });

  it("another shop's VIN is not a duplicate here", async () => {
    const r = await call(R.vehicles().POST, 'POST', '/vehicles?on_duplicate=return', { label: 'New', vin: 'FOREIGNVIN0000001' });
    expect(r.status).toBe(201);
    expect(r.json.data.id).not.toBe(FOREIGN_CAR);
  });
});

describe('(c) duplicates', () => {
  it('a known VIN returns the existing vehicle and creates nothing', async () => {
    const r = await call(R.vehicles().POST, 'POST', '/vehicles?on_duplicate=return', { label: 'Hilux again', vin: ` ${VIN.toLowerCase()} ` });
    expect(r.status).toBe(200);
    expect(r.json.meta.duplicate).toBe(true);
    expect(r.json.data.id).toBe(CAR);
    expect(fake.tables.vehicles).toHaveLength(2);
  });

  it('a known phone returns the existing customer, however it is written', async () => {
    for (const phone of ['020 5555 1234', '2055551234', '+8562055551234', '00856 20 5555-1234']) {
      const r = await call(R.customers().POST, 'POST', '/customers?on_duplicate=return', { name: 'Som Chai', phone });
      expect([phone, r.status, r.json.data.id]).toEqual([phone, 200, CUST]);
    }
    expect(fake.tables.customers).toHaveLength(2);
  });

  it('no VIN or no phone is never a duplicate', async () => {
    fake.tables.vehicles.push({ id: 'v-novin', shop_id: SHOP, label: 'No VIN', vin: '' });
    expect((await call(R.vehicles().POST, 'POST', '/vehicles?on_duplicate=return', { label: 'Also no VIN' })).status).toBe(201);
    expect((await call(R.customers().POST, 'POST', '/customers?on_duplicate=return', { name: 'Walk-in' })).status).toBe(201);
  });

  it('a retry replays the first answer', async () => {
    const send = () => R.vehicles().POST(new Request('https://x.test/api/v1/vehicles?on_duplicate=return', {
      method: 'POST', headers: { authorization: `Bearer ${HERMES}`, 'idempotency-key': 'same' },
      body: JSON.stringify({ label: 'Once', vin: 'NEWVIN00000000001' }),
    }));
    const a = await (await send()).json();
    const b = await (await send()).json();
    expect(b.data.id).toBe(a.data.id);
    expect(fake.tables.vehicles).toHaveLength(3);
  });

  it('is opt-in, so an existing integration sees no change', async () => {
    const r = await call(R.vehicles().POST, 'POST', '/vehicles', { label: 'Second', vin: VIN });
    expect(r.status).toBe(201);
    expect(r.json.data.id).not.toBe(CAR);
    expect((await call(R.vehicles().POST, 'POST', '/vehicles?on_duplicate=yes', { label: 'x' })).status).toBe(422);
  });

  it('finds a vehicle by exact VIN or plate', async () => {
    expect((await call(R.vehicles().GET, 'GET', `/vehicles?vin=${VIN.toLowerCase()}`)).json.data).toHaveLength(1);
    expect((await call(R.vehicles().GET, 'GET', `/vehicles?plate=${encodeURIComponent('ກຂ-4569')}`)).json.data).toHaveLength(1);
    expect((await call(R.vehicles().GET, 'GET', '/vehicles?plate=456')).json.data).toHaveLength(0);
  });

  it('reduces phones and plates to what identifies them', () => {
    expect(phoneKey('+66 81 234 5678')).toBe(phoneKey('081 234 5678'));
    expect(phoneKey('66 123')).toBe('');
    expect(phoneKey('')).toBe('');
    expect(plateKey(' ກຂ-45 69 ')).toBe(plateKey('ກຂ4569'));
  });
});

describe('(d) tax', () => {
  it('tax_rate 0 beats the shop default', async () => {
    const est = await call(R.estimates().POST, 'POST', '/estimates', { customer_id: CUST, lines: [line], tax_rate: 0 });
    expect(est.status).toBe(201);
    expect(est.json.data).toMatchObject({ status: 'draft', tax_rate: 0, totals: { tax: 0, total: 1800 } });
    const inv = await call(R.invoices().POST, 'POST', '/invoices', { customer_id: CUST, lines: [line], tax_rate: 0, currency: 'LAK' });
    expect(inv.json.data).toMatchObject({ status: 'draft', tax_rate: 0, currency: 'LAK', totals: { tax: 0, total: 1800 } });
  });

  it('a new document at D1 has none, whatever Settings says and whatever the key asks for', async () => {
    for (const extra of [{}, { tax_rate: 0.1 }]) {
      const est = await call(R.estimates().POST, 'POST', '/estimates', { customer_id: CUST, lines: [line], ...extra });
      expect(est.json.data.tax_rate).toBe(0);
      const inv = await call(R.invoices().POST, 'POST', '/invoices', { customer_id: CUST, lines: [line], ...extra });
      expect(inv.json.data.tax_rate).toBe(0);
    }
  });

  it('can be changed on a draft', async () => {
    expect((await call(R.estimate().PATCH, 'PATCH', `/estimates/${DRAFT}`, { tax_rate: 0 })).json.data.tax_rate).toBe(0);
    expect((await call(R.invoice().PATCH, 'PATCH', '/invoices/INV-0050', { tax_rate: 0 })).json.data.tax_rate).toBe(0);
  });

  it('is refused above 30%, so 8 is never 800%', async () => {
    expect((await call(R.estimates().POST, 'POST', '/estimates', { customer_id: CUST, lines: [line], tax_rate: 8 })).status).toBe(422);
  });

  it('is refused for a key without documents:tax', async () => {
    expect((await call(R.estimates().POST, 'POST', '/estimates', { customer_id: CUST, lines: [line], tax_rate: 0 }, CRM)).status).toBe(422);
    expect((await call(R.estimate().PATCH, 'PATCH', `/estimates/${DRAFT}`, { tax_rate: 0 }, CRM)).status).toBe(422);
  });

  it('keeps the line type and both languages', async () => {
    const r = await call(R.estimates().POST, 'POST', '/estimates', { customer_id: CUST, lines: [line, { ...line, type: 'labor' }], tax_rate: 0 });
    expect(r.json.data.lines.map((l: { type: string }) => l.type)).toEqual(['parts', 'labor']);
    expect(r.json.data.lines[0].lao_description).toBe('ຜ້າເບຣກໜ້າ');
  });
});

describe('(e) the off switch', () => {
  const writes: [string, () => Promise<{ status: number }>][] = [
    ['customers', () => call(R.customers().POST, 'POST', '/customers', { name: 'x' })],
    ['vehicles', () => call(R.vehicles().POST, 'POST', '/vehicles', { label: 'x' })],
    ['vehicle edit', () => call(R.vehicle().PATCH, 'PATCH', `/vehicles/${CAR}`, { mileage: '1' })],
    ['estimates', () => call(R.estimates().POST, 'POST', '/estimates', { customer_id: CUST, lines: [line] })],
    ['estimate edit', () => call(R.estimate().PATCH, 'PATCH', `/estimates/${DRAFT}`, { notes: 'x' })],
    ['invoices', () => call(R.invoices().POST, 'POST', '/invoices', { customer_id: CUST, lines: [line] })],
    ['invoice edit', () => call(R.invoice().PATCH, 'PATCH', '/invoices/INV-0050', { notes: 'x' })],
    ['job cards', () => call(R.jobCards().POST, 'POST', '/job-cards', { customer_id: CUST, vehicle_id: CAR, concern: 'x' })],
  ];
  const snapshot = () => JSON.stringify(
    ['customers', 'vehicles', 'estimates', 'invoices', 'job_cards'].map(t => fake.tables[t]));

  it.each(writes)('flag off stops: %s', async (_name, write) => {
    flags(false);
    const before = snapshot();
    expect((await write()).status).toBe(404);
    expect(snapshot()).toBe(before);
  });

  it.each(writes)('flag on allows: %s', async (_name, write) => {
    expect([200, 201]).toContain((await write()).status);
  });

  it.each(writes)('a revoked key stops: %s', async (_name, write) => {
    fake.tables.api_keys[0].revoked_at = '2026-12-11T00:00:00Z';
    expect((await write()).status).toBe(401);
  });

  it('flag off does not touch other keys', async () => {
    flags(false);
    expect((await call(R.estimates().POST, 'POST', '/estimates', { customer_id: CUST, lines: [line] }, CRM)).status).toBe(201);
  });

  it('the read-only key writes nothing', async () => {
    for (const [route, path, body] of [
      ['customers', '/customers', { name: 'x' }], ['vehicles', '/vehicles', { label: 'x' }],
      ['estimates', '/estimates', { customer_id: CUST, lines: [line] }], ['invoices', '/invoices', { customer_id: CUST, lines: [line] }],
      ['jobCards', '/job-cards', { customer_id: CUST, vehicle_id: CAR, concern: 'x' }],
    ] as const) {
      expect((await call(R[route]().POST, 'POST', path, body, HERMES_READ)).status).toBe(403);
    }
    expect((await call(R.me().GET, 'GET', '/me', undefined, HERMES_READ)).status).toBe(200);
  });

  it('every v1 write declares requiresWriteShop, which the switch depends on', () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap(f => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : f === 'route.ts' ? [p] : [];
    });
    for (const f of files(join(process.cwd(), 'app', 'api', 'v1'))) {
      const src = readFileSync(f, 'utf8');
      for (const part of src.split(/export const (?=POST|PATCH|PUT|DELETE)/).slice(1)) {
        expect([f, part.slice(0, 400).includes('requiresWriteShop: true')]).toEqual([f, true]);
      }
    }
  });
});

describe('job cards, repair orders and payments', () => {
  it('opens a Booked card for a known customer and car', async () => {
    const r = await call(R.jobCards().POST, 'POST', '/job-cards', { customer_id: CUST, vehicle_id: CAR, concern: 'grinding noise front left', technicians: ['Noy'] });
    expect(r.status).toBe(201);
    expect(r.json.data).toMatchObject({ status: 'Booked', customer_name: 'Somchai', vehicle: '2019 Toyota Hilux', concern: 'grinding noise front left' });
    expect(r.json.data.id).toMatch(/^JC-\d+$/);
    const row = fake.tables.job_cards.find(j => j.id === r.json.data.id);
    expect(row).toMatchObject({ shop_id: SHOP, labor_hours: 0, parts_total: 0, approval: 'Pending' });
    expect(fake.calls.rpc.some(c => c.fn === 'record_audit_event')).toBe(true);
  });

  it('needs an Idempotency-Key', async () => {
    const res = await R.jobCards().POST(new Request('https://x.test/api/v1/job-cards', {
      method: 'POST', headers: { authorization: `Bearer ${HERMES}` },
      body: JSON.stringify({ customer_id: CUST, vehicle_id: CAR, concern: 'x' }),
    }));
    expect(res.status).toBe(422);
  });

  it('refuses a status', async () => {
    expect((await call(R.jobCards().POST, 'POST', '/job-cards', { customer_id: CUST, vehicle_id: CAR, concern: 'x', status: 'Approved' })).status).toBe(422);
  });

  it('reads open and closed cards', async () => {
    expect((await call(R.jobCards().GET, 'GET', '/job-cards')).json.data.map((j: { id: string }) => j.id)).toEqual(['JC-1']);
    expect((await call(R.jobCards().GET, 'GET', '/job-cards?state=closed')).json.data.map((j: { id: string }) => j.id)).toEqual(['JC-0']);
    expect((await call(R.jobCard().GET, 'GET', '/job-cards/JC-0')).json.data.state).toBe('closed');
  });

  it('filters repair orders', async () => {
    const ids = async (q: string) => (await call(R.repairOrders().GET, 'GET', `/repair-orders${q}`)).json.data.map((r: { number: string }) => r.number);
    expect(await ids('?status=active')).toEqual(['RO-00001']);
    expect(await ids('?status=complete')).toEqual(['RO-00002']);
    expect(await ids('?closed_since=2026-12-11')).toEqual(['RO-00002']);
  });

  it('never returns what the shop keeps to itself', async () => {
    const ro = JSON.stringify((await call(R.repairOrders().GET, 'GET', '/repair-orders')).json.data);
    for (const secret of ['777', '555', '333', 'labor_rate', 'shop_id']) expect(ro).not.toContain(secret);
    expect(JSON.stringify((await call(R.payments().GET, 'GET', '/payments')).json)).not.toContain('private note');
  });

  it('filters payments by date', async () => {
    expect((await call(R.payments().GET, 'GET', '/payments?paid_since=2026-12-11T00:00:00Z')).json.data).toHaveLength(1);
    expect((await call(R.payments().GET, 'GET', '/payments?paid_since=2026-12-12T00:00:00Z')).json.data).toHaveLength(0);
  });

  it.each(['/job-cards?state=done', '/job-cards?since=2026', '/job-cards?checked_in_since=soon', '/job-cards?page=0'])('refuses %s', async path => {
    expect((await call(R.jobCards().GET, 'GET', path)).status).toBe(422);
  });
});
