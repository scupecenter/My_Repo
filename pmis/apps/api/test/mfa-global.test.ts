import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mfaGlobalDeleteSchema, mfaGlobalPutSchema } from '../src/settings/mfa-global.schema';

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

  it('the write is change-only and versioned, through the one settings-engine write door', () => {
    expect(mig).toContain('invalid_transition');
    expect(mig).toContain('precondition_failed');
    // One write door: the MFA screen delegates to admin_save_setting (9640), the same door the registry
    // card (9642) writes through — no second writer, no second audit action for require_mfa.
    expect(mig).toContain("admin_save_setting('require_mfa', 'global', NULL::text, NULL::uuid, NULL::text, to_jsonb(p_enabled), btrim(p_reason), NULL::integer)");
    expect(mig).not.toMatch(/UPDATE public\.settings SET/);
    expect(mig).not.toContain("log_audit_write('require_mfa_changed'");
    // The trail reads the engine audit rows from either screen, plus any legacy rows.
    expect(mig).toContain("action IN ('setting_update', 'setting_delete')");
    expect(mig).toContain("entity_id = 'require_mfa'");
    expect(mig).toContain('mfa_global_state()');
    expect(mig).toContain('audit_trail');
    expect(mig).toContain('exemptions_in_force');
  });

  it('deleting the setting returns the safe default through the one engine delete door', () => {
    expect(mig).toContain('admin_delete_require_mfa(p_reason text, p_version integer)');
    expect(mig).toContain("admin_delete_setting('require_mfa', 'global', NULL::text, NULL::uuid, NULL::text, btrim(p_reason))");
    expect(mig).not.toMatch(/DELETE FROM public\.settings/);
    // No row = registry default false, reported unset with version 0; setting it again upserts through the engine.
    expect(mig).toContain("'is_set', (s.key IS NOT NULL AND s.updated_by IS NOT NULL)");
    expect(mig).toContain("'version', CASE WHEN s.key IS NULL THEN 0");
    expect(mig).toContain('already deleted; the safe default (off) applies');
    expect(mig).toContain("'admin_delete_require_mfa(text,integer)'");
  });

  it('the DELETE query is strict: a reason only', () => {
    expect(mfaGlobalDeleteSchema.safeParse({ reason: 'Back to the default' }).success).toBe(true);
    expect(mfaGlobalDeleteSchema.safeParse({ reason: '' }).success).toBe(false);
    expect(mfaGlobalDeleteSchema.safeParse({}).success).toBe(false);
    expect(mfaGlobalDeleteSchema.safeParse({ reason: 'Back to the default', extra: 1 }).success).toBe(false);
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
