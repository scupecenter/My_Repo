/**
 * Migration 9161 / L-8: inbound_reject keeps one aggregate row per source and day after its 2000-row limit, instead of dropping silently.
 * No database: the migration and its mirror are identical, the body counts past the limit, and nothing but the function changes.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9161_inbound_reject_flood_counter', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '9161_inbound_reject_flood_counter.sql'), 'utf8');
const code = mig.split('\n').filter((l) => !l.startsWith('--')).join('\n');

describe('inbound_reject flood guard (L-8)', () => {
  it('the migration and its mirror are identical', () => {
    expect(mig).toBe(mirror);
  });
  it('counts past the limit on one aggregate row and keeps the 2000 detailed rows', () => {
    expect(code).toContain(">= 2000");
    expect(code).toContain("x.reason IS DISTINCT FROM 'flood_guard'");
    expect(code).toContain('attempts = attempts + 1');
    expect(code).toMatch(/INSERT INTO public\.inbound_requests[^;]*'flood_guard'/);
  });
  it('changes only the function: no table, column, index, grant, revoke or policy', () => {
    expect(code).not.toMatch(/CREATE TABLE|ALTER TABLE|CREATE INDEX|GRANT|REVOKE|POLICY|ROW LEVEL SECURITY/i);
  });
});
