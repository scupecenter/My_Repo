import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mfaGlobalPutSchema } from '../src/settings/mfa-global.schema';

/** Audit gap P10 (Q621; migration 9633): the global MFA switch door. Pure checks, no database. */
const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9633_mfa_global_enforcement', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '9633_mfa_global_enforcement.sql'), 'utf8');

describe('mfa global enforcement', () => {
  it('the migration and its mirror are identical', () => {
    expect(mig).toBe(mirror);
  });

  it('the door is owned by pmis_definer, closed to PUBLIC and open to pmis_app, with no table', () => {
    expect(mig).toMatch(/OWNER TO pmis_definer/);
    expect(mig).toMatch(/REVOKE ALL ON FUNCTION %s FROM PUBLIC/);
    expect(mig).toMatch(/GRANT EXECUTE ON FUNCTION %s TO pmis_app/);
    expect(mig).not.toMatch(/CREATE TABLE/i);
    expect(mig).toContain("calc_require_admin('admin.settings', true)");
    expect(mig).toContain('calc_require_reason(p_reason)');
    expect(mig).toContain('app_ctx_stepup()');
    expect(mig).toContain('settings_guarded_keys');
  });

  it('the switch is off by default and the 0142 seed is untouched', () => {
    expect(mig).toContain("'enabled', v");
    expect(mig).toContain('ELSE false END');
    expect(mig).not.toContain('GSDN Workspace requires MFA');
    expect(mig).not.toMatch(/INSERT INTO settings/);
  });

  it('the write is change-only, versioned and audited with before and after', () => {
    expect(mig).toContain('invalid_transition');
    expect(mig).toContain('precondition_failed');
    expect(mig).toContain("log_audit_write('require_mfa_changed', 'setting', 'require_mfa', before, after, btrim(p_reason))");
    expect(mig).toContain('mfa_global_state()');
    expect(mig).toContain('audit_trail');
    expect(mig).toContain('exemptions_in_force');
  });

  it('the PUT body is strict: a boolean and a reason', () => {
    expect(mfaGlobalPutSchema.safeParse({ enabled: true, reason: 'Because' }).success).toBe(true);
    expect(mfaGlobalPutSchema.safeParse({ enabled: false, reason: 'Because' }).success).toBe(true);
    expect(mfaGlobalPutSchema.safeParse({ enabled: true, reason: '' }).success).toBe(false);
    expect(mfaGlobalPutSchema.safeParse({ enabled: true }).success).toBe(false);
    expect(mfaGlobalPutSchema.safeParse({ enabled: 'yes', reason: 'Because' }).success).toBe(false);
    expect(mfaGlobalPutSchema.safeParse({ enabled: true, reason: 'Because', extra: 1 }).success).toBe(false);
  });
});
