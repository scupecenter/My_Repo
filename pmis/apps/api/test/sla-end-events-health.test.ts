import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Gap 30 (migration 4181): the end events check lists exactly the events the code and the SQL list accept, and changes nothing. File checks only, no database. */
const root = join(__dirname, '..');
const sql = readFileSync(join(root, 'prisma', 'migrations', '4181_sla_end_events_health', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, '..', '..', 'db', 'sql', '4181_sla_end_events_health.sql'), 'utf8');
const svc = readFileSync(join(root, 'src', 'sla', 'sla.service.ts'), 'utf8');
const events = (/const END_EVENTS = \[([^\]]+)\]/.exec(svc)![1]!).split(',').map((x) => x.trim().replace(/'/g, ''));

describe('SLA end events health (4181)', () => {
  it('the mirror is identical', () => {
    expect(sql).toBe(mirror);
  });

  it('checks every end event the code accepts, and no other', () => {
    const listed = [...sql.matchAll(/^\s+(?:FOR e IN SELECT \* FROM \(VALUES )?\('([a-z_.]+)', '[a-z]+', '[a-z_]+', /gm)].map((m) => m[1]);
    expect(listed).toEqual(events);
  });

  it('is read only: no write, no table, no setting, one function', () => {
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b\s+(INTO|public|FROM)?/i);
    expect(sql).not.toMatch(/CREATE TABLE|CREATE ROLE/i);
    expect(sql.match(/CREATE OR REPLACE FUNCTION/g)).toHaveLength(1);
    expect(sql).toContain("calc_require_admin('admin.settings', false)");
  });

  it('the service route needs the admin.settings view', () => {
    const fn = svc.slice(svc.indexOf('async endEventsHealth'), svc.indexOf('// ------------------------------------------------------------------ GET /settings/sla-rules'));
    expect(fn).toContain("requireModuleView(auth, 'admin.settings')");
    expect(fn).toContain('sla_end_events_health()');
  });
});
