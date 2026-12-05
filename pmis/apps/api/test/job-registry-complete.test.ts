import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Links and relations gap 31 (migration 4180): every scheduler step the registry lists asks job_enabled() first. Pure file checks, no database. */
const root = join(__dirname, '..');
const sql = readFileSync(join(root, 'prisma', 'migrations', '4180_job_registry_complete', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, '..', '..', 'db', 'sql', '4180_job_registry_complete.sql'), 'utf8');
const svc = readFileSync(join(root, 'src', 'jobs', 'jobs.service.ts'), 'utf8');
const NEW = ['alert_rules', 'link_triggers', 'calendar_year_reset', 'dashboard_snapshot'];

describe('job registry is complete (4180)', () => {
  it('the mirror is identical and seeds exactly the four missing steps, default ON, keeping existing rows', () => {
    expect(sql).toBe(mirror);
    const codes = [...sql.matchAll(/^\s*\('([a-z_]+)', '/gm)].map((m) => m[1]);
    expect(codes).toEqual(NEW);
    expect(sql).toContain('ON CONFLICT (code) DO NOTHING');
    expect(sql).not.toMatch(/CREATE TABLE|CREATE ROLE|CREATE OR REPLACE FUNCTION/i);
  });

  it('the service asks job_enabled() before each of them and never for the core daily step', () => {
    for (const c of NEW) expect(svc).toContain(`this.jobEnabled('${c}')`);
    expect(svc).not.toContain("jobEnabled('daily')");
    expect(svc).not.toContain("jobEnabled('sla_apply");
  });
});
