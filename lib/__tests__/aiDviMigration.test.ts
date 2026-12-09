import fs from 'fs';
import path from 'path';

/**
 * The phase 1 migration is a file only. These tests do not connect to a
 * database and do not apply the SQL.
 */
const sql = fs.readFileSync(
  path.resolve(__dirname, '../../supabase/migrations/2026-12-10_ai_dvi_phase1.sql'),
  'utf8',
);
const rollback = fs.readFileSync(
  path.resolve(__dirname, '../../supabase/migrations/2026-12-10_ai_dvi_phase1_rollback.sql'),
  'utf8',
);

function executable(text: string): string {
  return text.split('\n').filter(line => !line.trim().startsWith('--') && line.trim().length > 0).join('\n');
}

describe('ai dvi phase 1 migration', () => {
  const body = executable(sql);

  it('adds nullable columns and inserts the flag off', () => {
    expect(sql).toMatch(/NOT APPLIED/);
    expect(body).toMatch(/ADD COLUMN IF NOT EXISTS share_expires_at timestamptz/);
    expect(body).toMatch(/ADD COLUMN IF NOT EXISTS ai_reviewed_at timestamptz/);
    expect(body).toMatch(/ADD COLUMN IF NOT EXISTS ai_reviewed_by text/);
    expect(body).toMatch(/'ai_dvi'/);
    expect(body).toMatch(/false,\s*\n\s*'global'/);
    expect(sql.toLowerCase()).toMatch(/no time-based purge|there is no time-based purge/);
  });

  it('does not update rows, drop anything, or turn a flag on', () => {
    expect(body).not.toMatch(/\b(UPDATE|DELETE|DROP|TRUNCATE)\b/i);
    expect(body).not.toMatch(/enabled,\s*true|true,\s*'global'/i);
  });

  it('rollback removes only the new columns and the off flag', () => {
    const back = executable(rollback);
    expect(rollback).toMatch(/NOT APPLIED/);
    expect(back).toMatch(/DELETE FROM feature_flags/);
    expect(back).toMatch(/flag_key = 'ai_dvi'/);
    expect(back).toMatch(/enabled = false/);
    expect(back).toMatch(/DROP COLUMN IF EXISTS share_expires_at/);
    expect(back).toMatch(/DROP COLUMN IF EXISTS ai_reviewed_at/);
    expect(back).toMatch(/DROP COLUMN IF EXISTS ai_reviewed_by/);
    expect(back).not.toMatch(/DELETE FROM public\.inspections|TRUNCATE|DROP TABLE/i);
  });
});
