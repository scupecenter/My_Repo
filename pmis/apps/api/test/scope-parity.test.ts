import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { READ_PREFIXES } from '../src/auth/guest-routes';
import { TOKEN_SCOPE_PREFIXES } from '../src/auth/token-routes';

// Gap 40: the database lists and the route lists must say the same thing. Pure file checks, no database.
const sql = (f: string) => readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', f), 'utf8');
function sqlList(file: string, fn: string): string[] {
  const m = new RegExp(`FUNCTION ${fn}\\(\\)[\\s\\S]*?SELECT ARRAY\\[([\\s\\S]*?)\\]::text\\[\\]`).exec(sql(file));
  if (!m) throw new Error(`${fn} not found in ${file}`);
  return [...m[1]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!);
}

describe('API token scopes: SQL api_token_scopes() = TS TOKEN_SCOPE_PREFIXES', () => {
  const dbScopes = sqlList('890_api_tokens.sql', 'api_token_scopes');
  it('the same set of scopes', () => {
    expect([...dbScopes].sort()).toEqual(Object.keys(TOKEN_SCOPE_PREFIXES).sort());
  });
  it('every scope is a read scope with at least one route prefix', () => {
    for (const s of Object.keys(TOKEN_SCOPE_PREFIXES)) {
      expect(s).toMatch(/^[a-z_]+:read$/);
      expect(TOKEN_SCOPE_PREFIXES[s]!.length).toBeGreaterThan(0);
      for (const p of TOKEN_SCOPE_PREFIXES[s]!) expect(p).toMatch(/^\/[a-z0-9-]+$/);
    }
  });
});

describe('guest modules: SQL guest_access_modules() vs TS READ_PREFIXES', () => {
  const modules = sqlList('872_guest_access.sql', 'guest_access_modules');
  /** The route prefixes of each database module a guest may see. The register modules are read through /registers. */
  const MODULE_ROUTES: Record<string, string[]> = {
    sites: ['/sites', '/site-master', '/site360'],
    dashboard: ['/dashboard', '/project-status'],
    reports: ['/reports'],
    warehouse: ['/warehouse'],
    as_built: ['/as-built'],
    procurement: ['/registers'], contractors: ['/registers'], rf_design: ['/registers'], acquisition: ['/registers'], gecol: ['/registers'], hlc: ['/registers'],
    permits_hse: ['/registers'], quality: ['/registers'], issues: ['/registers'], risks: ['/registers'], change_control: ['/registers'], readiness: ['/registers'],
    meetings: ['/registers'],
  };
  /** Prefixes that are the shell of the app, not a module. */
  const SHELL = ['/auth/session', '/me', '/regions', '/ui', '/health', '/notifications/unread-count', '/nav-layout', '/settings/nav-layout', '/settings/ui-features', '/settings/identity'];

  it('every database module has a route mapping, and every mapping names a module', () => {
    expect([...modules].sort()).toEqual(Object.keys(MODULE_ROUTES).sort());
  });
  it('every mapped route is a guest read prefix', () => {
    for (const m of modules) for (const p of MODULE_ROUTES[m] ?? []) expect(READ_PREFIXES).toContain(p);
  });
  it('every guest read prefix is a module route or a shell route', () => {
    const claimed = new Set([...Object.values(MODULE_ROUTES).flat(), ...SHELL]);
    expect(READ_PREFIXES.filter((p) => !claimed.has(p))).toEqual([]);
  });
});
