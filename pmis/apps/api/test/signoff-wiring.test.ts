import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * ENG-15 sign-off: the pieces agree with each other. Pure checks, no database: every SQL door the service calls is defined by a migration,
 * every route of the controller is in the contract, and the classes are registered in the app module.
 */
const api = join(__dirname, '..');
const migrationsDir = join(api, 'prisma', 'migrations');
const sql = readdirSync(migrationsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => readFileSync(join(migrationsDir, d.name, 'migration.sql'), 'utf8'))
  .join('\n');
const contract = readFileSync(join(api, '..', '..', 'contracts', 'openapi.yaml'), 'utf8');
const appModule = readFileSync(join(api, 'src', 'app.module.ts'), 'utf8');

describe("ENG-15 sign-off", () => {
  it('every SQL door the service calls is defined by a migration', () => {
    const doors = ["signoff_settings_json", "wf_task_levels", "admin_save_signoff_settings", "trust_resolve_policy", "admin_save_trust_policy", "trust_grant_exception", "trust_approve_exception", "trust_signoff_state", "trust_gate", "trust_verify_chain", "trust_key_purposes_list", "trust_record_verification"];
    for (const d of doors) expect(sql, `${d} is not defined in any migration`).toMatch(new RegExp(`${d}\\s*[(']`));
  });
  it('every route of the controller is in the contract', () => {
    const routes: [string, string][] = [["get", "/signoff-settings"], ["get", "/settings/document-signoff"], ["put", "/settings/document-signoff"], ["get", "/documents/signoffs"], ["post", "/documents/signoffs"], ["post", "/documents/signoffs/revocations"], ["get", "/documents/signoffs/:id/copy"], ["post", "/documents/signoffs/lifecycle"], ["get", "/documents/signoffs/:id/verify"], ["get", "/settings/trust-policy"], ["put", "/settings/trust-policy"], ["post", "/settings/trust-policy/exceptions"], ["get", "/documents/trust/key-purposes"], ["get", "/documents/trust/evidence"], ["post", "/documents/signoffs/:id/verify"], ["put", "/settings/trust-activation"], ["post", "/settings/trust-activation/test"], ["post", "/settings/trust-activation/wipe"], ["post", "/documents/trust/key-purposes/status"]];
    for (const [method, path] of routes) {
      const pattern = path.split('/').map((s) => (s.startsWith(':') ? '\\{[^}]+\\}' : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/');
      expect(new RegExp(`^  ${pattern}:`, 'm').test(contract), `${method} ${path} is not in openapi.yaml`).toBe(true);
    }
  });
  it('the classes are registered in the app module', () => {
    for (const c of ["SignoffController", "SignoffService"]) expect(appModule, `${c} is not in app.module.ts`).toContain(c);
  });

  it('trust activation settings are whitelisted and projected, never a secret store', () => {
    expect(sql).toContain("kk NOT IN ('enabled', 'evidence_retention_days', 'anchor_period_days', 'verify_public', 'exception_max_days', 'channels')");
    expect(sql).not.toContain("nxt := (p_config - 'version')");
    expect(sql).not.toContain("RETURN coalesce(s, '{\"version\":0,\"enabled\":false}'::jsonb)");
  });
});
