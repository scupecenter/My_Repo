import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Migration 0838 least privilege (N-091): static checks, no database. Both tables closed by RLS, owner-only SELECT policy, column grants only on the tables of other features. */
const dir = join(__dirname, '..', 'prisma', 'migrations', '0838_my_alert_rules', 'migration.sql');
const sql = readFileSync(dir, 'utf8').replace(/--[^\n]*/g, '');
const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '838_my_alert_rules.sql'), 'utf8');

describe('my alert rules: row security and grants', () => {
  it('the SQL mirror is identical to the migration', () => {
    expect(mirror).toBe(readFileSync(dir, 'utf8'));
  });

  it.each(['user_alert_rules', 'user_alert_rule_fires'])('%s has RLS enabled and forced', (t) => {
    expect(sql).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY`);
    expect(sql).toContain(`ALTER TABLE public.${t} FORCE ROW LEVEL SECURITY`);
  });

  it('the only policies are owner-only SELECT on the caller, none for insert, update or delete', () => {
    const pol = [...sql.matchAll(/CREATE POLICY (\w+) ON public\.(\w+) FOR (\w+) USING \(([^;]+)\);/g)];
    expect(pol.map((m) => `${m[2]}:${m[3]}`).sort()).toEqual(['user_alert_rule_fires:SELECT', 'user_alert_rules:SELECT']);
    for (const m of pol) expect(m[4]).toContain('public.app_actor()');
    expect(sql).not.toMatch(/CREATE POLICY[^;]*FOR (ALL|INSERT|UPDATE|DELETE)/);
  });

  it('pmis_app has no table grant on either table', () => {
    expect(sql).toMatch(/REVOKE ALL ON public\.user_alert_rules, public\.user_alert_rule_fires FROM pmis_app/);
    expect(sql).not.toMatch(/GRANT [A-Z, ]+ ON public\.user_alert_rules[^;]*TO pmis_app/);
  });

  it('the definer reads other tables by column only, never the whole table', () => {
    expect(sql).not.toMatch(/GRANT SELECT ON public\.(users|register_records|register_definitions)/);
    expect(sql).toMatch(/GRANT SELECT \([^)]+\) ON public\.users TO pmis_definer/);
    expect(sql).toMatch(/GRANT SELECT \([^)]+\) ON public\.register_records TO pmis_definer/);
    expect(sql).toMatch(/GRANT SELECT \([^)]+\) ON public\.register_definitions TO pmis_definer/);
    expect(sql).not.toMatch(/GRANT SELECT \([^)]*\b(password|email|phone|token)[^)]*\) ON public\.users/);
  });
});
