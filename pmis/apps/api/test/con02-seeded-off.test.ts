import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * CON-02: the six SEEDED_OFF loops of job-gate.ts must be seeded
 * is_active=false explicitly (job_registry defaults is_active to true, so
 * the 202612311101 seed without the column seeded them ON), and the
 * corrective UPDATE must never switch off a row an admin touched
 * (admin_save_job_registry stamps rev+1/updated_by). Pure checks, no DB.
 */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(
  join(__dirname, '..', 'prisma', 'migrations', '202612311300_con02_seeded_off_explicit', 'migration.sql'),
  'utf8',
);
const mirror = readFileSync(join(root, 'db', 'sql', '202612311300_con02_seeded_off_explicit.sql'), 'utf8');
const gate = readFileSync(join(__dirname, '..', 'src', 'jobs', 'job-gate.ts'), 'utf8');
const framework = readFileSync(
  join(__dirname, '..', 'src', 'integrations', 'framework', 'integration-framework.service.ts'),
  'utf8',
);

const SEEDED_OFF = ['inbound_pull', 'om_connector', 'connector_retry', 'itsm_sync', 'mailbox_sync', 'ai_eval_scheduled'];
const SEEDED_ON = ['teams_dispatch', 'slack_dispatch', 'mobile_push'];

describe('CON-02 seeded-off explicit (202612311300)', () => {
  it('mirror is byte-identical to the migration', () => {
    expect(mirror).toBe(migration);
  });

  it('seeds every code with an explicit is_active, six OFF and three ON', () => {
    for (const code of SEEDED_OFF) {
      expect(migration).toMatch(new RegExp(`\\('${code}',[^)]*,'(?:minutes|weekly)',false\\)`));
    }
    for (const code of SEEDED_ON) {
      expect(migration).toMatch(new RegExp(`\\('${code}',[^)]*,'minutes',true\\)`));
    }
  });

  it('the six OFF codes are exactly the SEEDED_OFF_CODES of job-gate.ts', () => {
    const line = gate.split('\n').find((l) => l.includes('SEEDED_OFF_CODES')) ?? '';
    for (const code of SEEDED_OFF) expect(line).toContain(`'${code}'`);
    for (const code of SEEDED_ON) expect(line).not.toContain(`'${code}'`);
  });

  it('corrective UPDATE only touches rows no admin ever touched', () => {
    const updates = migration.match(/UPDATE public\.job_registry SET is_active = false[\s\S]*?;/g) ?? [];
    expect(updates.length).toBe(2);
    for (const u of updates) {
      expect(u).toContain('rev = 0');
      expect(u).toContain('updated_by IS NULL');
    }
    // itsm_sync additionally requires that no sync ever ran.
    expect(migration).toContain('itsm_sync_state');
  });

  it('connector_loop_activate stamps rev/updated_by like admin_save_job_registry', () => {
    expect(migration).toContain('rev = rev + 1');
    expect(migration).toContain('updated_by = public.app_actor()');
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.%s FROM PUBLIC");
  });

  it('the definer door checks admin.settings + reason itself and audits the switch', () => {
    expect(migration).toContain("PERFORM public.calc_require_admin('admin.settings', true);");
    expect(migration).toContain('PERFORM public.calc_require_reason(p_reason);');
    expect(migration).toContain("public.log_audit_write('connector_loop_activate'");
    // The internal checks run before any write in the function body.
    expect(migration.indexOf('calc_require_admin')).toBeLessThan(migration.indexOf('UPDATE public.job_registry\n       SET is_active = p_active'));
  });

  it('enable/disable never swallow a loop activation failure as success', () => {
    const calls = framework.split('\n').filter((l) => l.includes('connector_loop_activate('));
    expect(calls).toHaveLength(2);
    for (const call of calls) expect(call).not.toContain('.catch(');
  });
});
