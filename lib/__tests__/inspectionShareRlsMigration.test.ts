import fs from 'fs';
import path from 'path';

/**
 * Static checks on the anon-read lockdown. They do not connect to Postgres
 * and do not prove row-level security. The proof that anon cannot list
 * shared inspections is tests/db/run-inspection-share-rls-tests.mjs, which
 * applies this file to a throwaway local cluster.
 */
const sql = fs.readFileSync(
  path.resolve(__dirname, '../../supabase/migrations/2026-12-10_drop_inspections_anon_share_read.sql'),
  'utf8',
).replace(/\r\n/g, '\n');

const rollback = fs.readFileSync(
  path.resolve(__dirname, '../../supabase/migrations/2026-12-10_drop_inspections_anon_share_read_rollback.sql'),
  'utf8',
).replace(/\r\n/g, '\n');

function executable(text: string): string {
  return text
    .split('\n')
    .filter(line => !line.trim().startsWith('--') && line.trim().length > 0)
    .join('\n');
}

describe('drop inspections anon share read', () => {
  const body = executable(sql);

  it('drops only the public share policy and revokes anon', () => {
    expect(body).toMatch(/DROP POLICY IF EXISTS "inspections_public_share_read" ON public\.inspections/);
    expect(body).toMatch(/REVOKE ALL ON TABLE public\.inspections FROM anon/);
  });

  it('does not touch staff policies, other tables, or row data', () => {
    expect(body).not.toMatch(/inspections_shop_scoped|owner_isolation/);
    expect(body).not.toMatch(/\b(DELETE|TRUNCATE|UPDATE|INSERT|DROP TABLE|ALTER TABLE)\b/i);
    expect(body).not.toMatch(/authenticated|service_role/);
  });

  it('names the rollback file', () => {
    expect(sql).toMatch(/2026-12-10_drop_inspections_anon_share_read_rollback\.sql/);
  });

  it('rollback restores the anon grant and the old policy, and says that re-opens the leak', () => {
    const bodyRollback = executable(rollback);
    expect(rollback).toMatch(/re-opens the leak/i);
    expect(bodyRollback).toMatch(/GRANT ALL ON TABLE public\.inspections TO anon/);
    expect(bodyRollback).toMatch(/CREATE POLICY "inspections_public_share_read"/);
    expect(bodyRollback).toMatch(/FOR SELECT\s+TO anon\s+USING \(share_token IS NOT NULL\)/);
    expect(bodyRollback).not.toMatch(/DROP TABLE|DELETE FROM|TRUNCATE/i);
  });
});
