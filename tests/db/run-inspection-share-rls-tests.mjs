#!/usr/bin/env node
/**
 * Proves the anon role cannot list or read shared inspections after
 * supabase/migrations/2026-12-10_drop_inspections_anon_share_read.sql.
 *
 *   npm run test:db:inspection-share
 *
 * What this proves: against a real Postgres 16 cluster this process starts
 * and then deletes, with RLS enabled:
 *   - Before the migration, anon can list every row whose share_token is set
 *     and cannot see a row that has no token. That is the leak.
 *   - After the migration, anon has no table privileges, so SELECT fails with
 *     permission denied even when the query names a valid share token.
 *   - service_role (BYPASSRLS, the role the service-role key uses) can still
 *     read the one row whose share_token matches, and a missing token matches
 *     nothing. That is the customer-link query.
 *   - An authenticated member of shop A can still read shop A's rows, including
 *     the one with no share token, and cannot read shop B's row by its token.
 *   - inspections_shop_scoped and owner_isolation are still there.
 *   - The rollback file restores the leak, so the rollback is real.
 *
 * What this does not prove: it does not boot Next.js or PostgREST, so it does
 * not execute GET /api/inspection-share. The route tests cover that handler
 * with a stand-in database. It also does not use the production schema; the
 * inspections table here has only the columns the policy touches.
 *
 * Safety: this file never reads DATABASE_URL, SUPABASE_URL, or any other
 * connection string. It talks only to a cluster it creates under os.tmpdir()
 * on a Unix socket, with listen_addresses empty, and it removes that cluster
 * before exiting. It does not apply the migration to production or staging.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const PG_BIN = '/usr/lib/postgresql/16/bin';
const migrationPath = resolve(root, 'supabase/migrations/2026-12-10_drop_inspections_anon_share_read.sql');
const rollbackPath = resolve(root, 'supabase/migrations/2026-12-10_drop_inspections_anon_share_read_rollback.sql');

const dir = mkdtempSync(join(tmpdir(), 'rd1-inspection-rls-'));
const dataDir = join(dir, 'data');
const socketDir = join(dir, 'sock');
mkdirSync(socketDir, { mode: 0o700 });

let started = false;

function run(bin, args, input) {
  const r = spawnSync(join(PG_BIN, bin), args, {
    input,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

function psql(sql, label) {
  const r = run('psql', [
    '-h', socketDir, '-U', 'postgres', '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1', '-X', '-q', '-f', '-',
  ], sql);
  if (r.code !== 0) {
    console.error(r.out);
    throw new Error(`${label} failed`);
  }
  return r.out;
}

function scalar(sql) {
  const r = run('psql', [
    '-h', socketDir, '-U', 'postgres', '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1', '-X', '-tAc', sql,
  ]);
  if (r.code !== 0) throw new Error(r.out);
  // -t does not hide the BEGIN/SET/COMMIT tags when several statements share
  // one -c. The query result is the last line that is not one of those tags.
  const tags = new Set(['BEGIN', 'COMMIT', 'ROLLBACK', 'SET', 'DO']);
  const lines = r.out.split('\n').map(line => line.trim()).filter(line => line && !tags.has(line));
  return lines[lines.length - 1] ?? '';
}

function expectEqual(sql, expected, label) {
  const got = scalar(sql);
  if (got !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(got)}`);
  console.log(`✓ ${label}`);
}

function expectDenied(sql, label) {
  const r = run('psql', [
    '-h', socketDir, '-U', 'postgres', '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1', '-X', '-tAc', sql,
  ]);
  if (r.code === 0) throw new Error(`${label}: query succeeded:\n${r.out}`);
  if (!/permission denied/i.test(r.out)) {
    throw new Error(`${label}: expected permission denied, got:\n${r.out}`);
  }
  console.log(`✓ ${label}`);
}

function cleanup() {
  if (started) run('pg_ctl', ['-D', dataDir, '-m', 'immediate', 'stop']);
  rmSync(dir, { recursive: true, force: true });
}

function assertMigrationIsOnlyTheLockdown(sql) {
  const executable = sql
    .split('\n')
    .filter(line => !line.trim().startsWith('--') && line.trim().length > 0)
    .join('\n');
  const forbidden = /^\s*(DELETE|TRUNCATE|UPDATE|INSERT|DROP TABLE|DROP SCHEMA|ALTER TABLE)/im;
  if (forbidden.test(executable)) {
    throw new Error('migration contains a statement this test refuses to run');
  }
  if (!/DROP POLICY IF EXISTS "inspections_public_share_read" ON public\.inspections/i.test(executable)) {
    throw new Error('migration does not drop inspections_public_share_read');
  }
  if (!/REVOKE ALL ON TABLE public\.inspections FROM anon/i.test(executable)) {
    throw new Error('migration does not revoke anon on inspections');
  }
  if (/inspections_shop_scoped|owner_isolation/i.test(executable)) {
    throw new Error('migration mentions a staff policy it must leave alone');
  }
}

async function main() {
  if (!dir.startsWith(tmpdir())) throw new Error('refusing to use a data directory outside the temp dir');

  const migration = readFileSync(migrationPath, 'utf8');
  const rollback = readFileSync(rollbackPath, 'utf8');
  assertMigrationIsOnlyTheLockdown(migration);

  const init = run('initdb', ['-D', dataDir, '-U', 'postgres', '--auth=trust', '--no-sync']);
  if (init.code !== 0) throw new Error(init.out);

  const start = run('pg_ctl', [
    '-D', dataDir, '-l', join(dir, 'server.log'), '-w', '-o',
    `-k ${socketDir} -c listen_addresses= -c unix_socket_directories=${socketDir}`,
    'start',
  ]);
  if (start.code !== 0) throw new Error(start.out);
  started = true;

  const listen = scalar('SHOW listen_addresses');
  if (listen !== '') throw new Error(`cluster is listening on TCP (${JSON.stringify(listen)})`);

  psql(readFileSync(resolve(here, 'inspection-share', 'stub_schema.sql'), 'utf8'), 'stub schema');
  console.log('✓ stub schema');

  expectEqual(
    `BEGIN; SET LOCAL ROLE anon; SELECT count(*) FROM public.inspections; COMMIT;`,
    '2',
    'before the fix, anon lists both shared inspections without a token',
  );
  expectEqual(
    `BEGIN; SET LOCAL ROLE anon; SELECT count(*) FROM public.inspections WHERE share_token IS NULL; COMMIT;`,
    '0',
    'before the fix, anon still cannot see an inspection that has no share token',
  );
  expectEqual(
    `BEGIN; SET LOCAL ROLE anon; SELECT vin FROM public.inspections WHERE share_token = 'token-b-shared'; COMMIT;`,
    'VIN-B',
    'before the fix, anon can read a shared inspection when it knows the token',
  );

  psql(migration, 'migration');
  console.log('✓ migration applied to the throwaway cluster');

  expectEqual(
    `SELECT COUNT(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'inspections' AND policyname = 'inspections_public_share_read'`,
    '0',
    'inspections_public_share_read is gone',
  );
  expectEqual(
    `SELECT COUNT(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'inspections' AND policyname = 'inspections_shop_scoped'`,
    '1',
    'inspections_shop_scoped is unchanged',
  );
  expectEqual(
    `SELECT COUNT(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'inspections' AND policyname = 'owner_isolation'`,
    '1',
    'owner_isolation is unchanged',
  );
  for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
    expectEqual(
      `SELECT has_table_privilege('anon', 'public.inspections', '${privilege}')`,
      'f',
      `anon has no ${privilege} on inspections`,
    );
  }
  expectEqual(
    `SELECT has_table_privilege('authenticated', 'public.inspections', 'SELECT')`,
    't',
    'authenticated still has SELECT',
  );
  expectEqual(
    `SELECT has_table_privilege('service_role', 'public.inspections', 'SELECT')`,
    't',
    'service_role still has SELECT',
  );

  expectDenied(
    `BEGIN; SET LOCAL ROLE anon; SELECT count(*) FROM public.inspections; COMMIT;`,
    'anon cannot list inspections',
  );
  expectDenied(
    `BEGIN; SET LOCAL ROLE anon; SELECT vin FROM public.inspections WHERE share_token = 'token-b-shared'; COMMIT;`,
    'anon cannot read a shared inspection by its token',
  );

  expectEqual(
    `BEGIN; SET LOCAL ROLE service_role; SELECT vin FROM public.inspections WHERE share_token = 'token-b-shared'; COMMIT;`,
    'VIN-B',
    'service_role still loads the one row for a valid share token',
  );
  expectEqual(
    `BEGIN; SET LOCAL ROLE service_role; SELECT count(*) FROM public.inspections WHERE share_token = 'not-a-token'; COMMIT;`,
    '0',
    'service_role matches nothing for an unknown token',
  );

  psql(`
    BEGIN;
    SET LOCAL ROLE authenticated;
    SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
    DO $$
    DECLARE n int;
    BEGIN
      SELECT count(*) INTO n FROM public.inspections;
      IF n <> 2 THEN
        RAISE EXCEPTION 'shop A member saw % inspection rows, expected 2', n;
      END IF;
      SELECT count(*) INTO n FROM public.inspections WHERE share_token IS NULL;
      IF n <> 1 THEN
        RAISE EXCEPTION 'shop A member could not read the unshared inspection (% rows)', n;
      END IF;
      SELECT count(*) INTO n FROM public.inspections WHERE share_token = 'token-b-shared';
      IF n <> 0 THEN
        RAISE EXCEPTION 'shop A member read shop B by share token';
      END IF;
    END $$;
    COMMIT;
  `, 'authenticated shop member');
  console.log('✓ a shop member still reads only their own inspections');

  psql(migration, 'migration applied again');
  expectDenied(
    `BEGIN; SET LOCAL ROLE anon; SELECT count(*) FROM public.inspections; COMMIT;`,
    'running the migration twice stays closed',
  );

  psql(rollback, 'rollback');
  expectEqual(
    `BEGIN; SET LOCAL ROLE anon; SELECT count(*) FROM public.inspections; COMMIT;`,
    '2',
    'rollback restores the anon list of shared inspections',
  );
  expectEqual(
    `SELECT COUNT(*) FROM pg_policies WHERE policyname = 'inspections_public_share_read'`,
    '1',
    'rollback recreates inspections_public_share_read',
  );

  console.log('All inspection share RLS checks passed.');
}

main()
  .then(() => { cleanup(); })
  .catch(err => {
    console.error(err instanceof Error ? err.message : err);
    cleanup();
    process.exit(1);
  });
