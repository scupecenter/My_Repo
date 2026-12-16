import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The generic system (contracts 0.15.9615 and 0.15.9979): the domain is a setting, the visible design is 'sapphire'.
 * Pure checks, no database. No company domain or company design name is hardcoded anywhere in code.
 */
const root = join(__dirname, '..', '..', '..');
const sql = (f: string) => readFileSync(join(root, 'db', 'sql', f), 'utf8');
const api = (f: string) => readFileSync(join(__dirname, '..', 'src', f), 'utf8');
const web = (f: string) => readFileSync(join(root, 'apps', 'web', 'src', f), 'utf8');
const mig9615 = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9615_system_domain_value', 'migration.sql'), 'utf8');
const mig9979 = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9979_sapphire_brand', 'migration.sql'), 'utf8');

describe('the generic system', () => {
  it('the two migrations and their mirrors are identical', () => {
    expect(mig9615).toBe(sql('9615_system_domain_value.sql'));
    expect(mig9979).toBe(sql('9979_sapphire_brand.sql'));
  });

  it('9615: the system.domain setting is a string kind with a domain pattern, and the writer accepts it', () => {
    expect(mig9615).toContain('"group": "system", "key": "system.domain", "kind": "string", "max": 253, "default": ""');
    expect(mig9615).toContain('"pattern": "^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$"');
    expect(mig9615).toContain("ELSIF c ->> 'kind' = 'string' THEN");
    expect(mig9615).toContain("(c ->> 'pattern') IS NOT NULL");
    expect(mig9615).not.toMatch(/aljeel/i);
  });

  it('9979: the visible design is sapphire in the constraint, the data, the setting and ui_brands(); the owner team is untouched', () => {
    expect(mig9979).toContain("ui_brand IN ('current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'primer')");
    expect(mig9979).toContain("UPDATE users SET ui_brand = 'sapphire', updated_at = now() WHERE ui_brand = 'sham'");
    expect(mig9979).toContain("jsonb_set(value, '{default_brand}', '\"sapphire\"'::jsonb)");
    expect(mig9979).toContain("SELECT ARRAY['current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'primer']::text[]");
    const body = mig9979.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    expect(body).not.toContain('task_delay_periods');
    expect(body).not.toContain('register_fields');
    expect(body).not.toContain("SET ui_brand = 'sham'");
    expect(body).not.toContain("IN ('current', 'sham'");
    expect(mig9979).toContain("IF ('sham' = ANY (public.ui_brands()))"); // the self-check guards against the old value
  });

  it('no company domain is hardcoded in code: the problem base reads the setting', () => {
    for (const f of ['db/problem.filter.ts', 'settings/maintenance.service.ts']) {
      expect(api(f)).not.toContain('pmis.aljeel.internal');
    }
    expect(web('mocks/handlers.ts')).not.toContain('pmis.aljeel.internal');
    expect(web('mocks/handlers.ts')).toContain('https://example.invalid/problems/');
    expect(api('db/problem.filter.ts')).toContain('DomainService');
    expect(api('db/problem.filter.ts')).toContain('NEUTRAL_PROBLEM_BASE');
    expect(api('settings/maintenance.service.ts')).toContain('baseForRequest');
    expect(api('settings/domain.service.ts')).toContain("SELECT value FROM settings WHERE key = 'system.domain'");
    // the test asserts the shape of the problem type, never a company domain (the regex form hid it from a plain search)
    const misc = readFileSync(join(__dirname, 'misc.test.ts'), 'utf8');
    expect(misc).not.toContain('pmis');
    expect(misc).toContain('/^https:\\/\\/[^/]+\\/problems\\/not_found$/');
  });

  it('the visible design is sapphire in the API, the web and the contract; the fingerprint stays', () => {
    expect(api('settings/ui-identity.service.ts')).toContain("'sapphire'");
    expect(api('settings/ui-identity.service.ts')).not.toContain("'sham'");
    expect(web('lib/brands.ts')).toContain("'sapphire'");
    expect(web('lib/brands.ts')).not.toMatch(/BRANDS = \[[^\]]*'sham'/);
    expect(web('styles/tokens.css')).toContain('[data-brand=sapphire]');
    expect(web('styles/tokens.css')).not.toContain('[data-brand=sham]');
    expect(readFileSync(join(root, 'design', 'tokens.css'), 'utf8')).toContain('[data-brand=sapphire]');
    // the fingerprint is not a visible name: storage keys, session cookie and code identifiers stay
    expect(web('lib/brands.ts')).toContain("localStorage.setItem('sham.brand'");
    expect(api('auth/session.service.ts')).toContain("COOKIE_NAME = 'sham_session'");
  });
});
