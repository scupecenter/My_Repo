import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DELEGATION_POLICY_DEFAULTS } from '../src/delegations/delegations.service';

/**
 * Delegation policy (12431): activation settings enforced on every create. Static checks over
 * the migration, service, controller and screen; the doors run in the database suites.
 */
const root = join(__dirname, '..', '..', '..');
const read = (f: string) => readFileSync(join(root, f), 'utf8');
const sql = read('db/sql/12431_delegation_policy.sql');
const mirror = read('apps/api/prisma/migrations/12431_delegation_policy/migration.sql');
const svc = read('apps/api/src/delegations/delegations.service.ts');
const ctl = read('apps/api/src/delegations/delegations.controller.ts');
const screen = read('apps/web/src/pages/Delegation.tsx');

describe('delegation policy (12431)', () => {
  it('the default keeps today\u2019s behaviour', () => {
    expect(DELEGATION_POLICY_DEFAULTS).toEqual({
      enabled: true, max_days: null, allow_full: true, allow_redelegate: true, notify_parties: true,
    });
    expect(sql).toContain('enabled boolean NOT NULL DEFAULT true');
    expect(sql).toContain('INSERT INTO delegation_policy (id) VALUES (1)');
  });

  it('the mirror is byte-identical and the doors are guarded and audited', () => {
    expect(mirror).toBe(sql);
    for (const door of ['admin_delegation_policy', 'admin_save_delegation_policy',
      'admin_reset_delegation_policy', 'delegation_policy_check', 'admin_delegation_policy_test']) {
      expect(sql).toContain(door);
    }
    expect(sql).toContain("calc_require_admin('admin.settings', true)");
    expect(sql).toContain('calc_require_reason');
    expect(sql).toContain('precondition_failed');
    expect(sql).toContain("'delegation_policy_save'");
    expect(sql).toContain("'delegation_policy_reset'");
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    // The writing/reading doors check their caller, the check share-locks the policy row so a
    // concurrent save cannot slip a create past a tightened policy, and the table revoke
    // names both app roles in one statement (app_grants grants sham_app directly), with
    // each branch guarded by the roles it names existing.
    expect(sql).toContain('delegation_notify');
    // The notice goes through the central unit from the delegation row: no direct insert into
    // notifications, no caller-chosen recipient or text, and the catalogue/reset patches fail loud.
    expect(sql).toContain('notify_emit(rcpts');
    expect(sql).not.toContain('INSERT INTO public.notifications');
    expect(sql).toContain('delegation_notify(p_delegation uuid)');
    expect(sql).toContain('only the delegator can notify');
    expect(sql).toContain("RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'");
    expect(sql).toContain("RAISE EXCEPTION 'data_reset_plan: the configuration keep-list anchor was not found'");
    expect(sql.match(/RAISE EXCEPTION 'no signed-in actor'/g)?.length).toBe(2);
    expect(sql).toContain('WHERE id = 1 FOR SHARE');
    expect(sql).toContain('REVOKE INSERT, UPDATE, DELETE, SELECT ON delegation_policy FROM sham_app, pmis_app;');
    expect(sql).toContain('REVOKE INSERT, UPDATE, DELETE, SELECT ON delegation_policy FROM sham_app;');
    expect(sql).not.toContain('ON delegation_policy FROM pmis_app;');
    // app_grants runs after every migrate deploy with a blanket grant to sham_app,
    // so the narrowing must be repeated there or the direct grant comes back.
    expect(read('db/sql/app_grants.sql')).toContain('REVOKE ALL ON delegation_policy FROM sham_app, pmis_app;');
  });

  it('the check refuses disabled, forbidden full/re-delegation and over-long delegations', () => {
    expect(sql).toContain('Delegation is disabled in Settings.');
    expect(sql).toContain('A full delegation is not allowed');
    expect(sql).toContain('Re-delegation is not allowed');
    expect(sql).toContain('longer than the policy maximum');
    expect(sql).toContain("'dry_run', true");
    // Enforcement is on the create path, before idm_delegate, and the delegate is notified.
    expect(svc).toContain('delegation_policy_check');
    expect(svc.indexOf('SELECT delegation_policy_check')).toBeLessThan(svc.indexOf('SELECT idm_delegate'));
    expect(svc).toContain('delegation_notify');
    // The policy check sees the effective scope and the actual re-delegation (parent), and
    // saving or resetting the policy is a step-up action like creating or revoking.
    expect(svc).toContain('b.allow_redelegate || parent !== null');
    expect(svc).toContain("b.scope === 'full' && (!byModules || coversAllModules) ? 'full' : 'partial'");
    expect(svc).toContain('delegation_notify(${rows[0]!.id}::uuid)');
    expect(svc.indexOf('this.parentFor')).toBeLessThan(svc.indexOf('SELECT delegation_policy_check'));
    expect(svc).toContain('savePolicy(auth: AuthContext');
    expect(svc).toContain('resetPolicy(auth: AuthContext');
    expect(screen).toContain('Object.keys(draft).length > 0');
    expect(svc).toContain('notify_parties');
  });

  it('the routes and the screen carry policy, dry-run test and reset in ar/en', () => {
    for (const route of ["@Get('policy')", "@Put('policy')", "@Post('policy/test')", "@Post('policy/reset')"]) {
      expect(ctl).toContain(route);
    }
    expect(screen).toContain('deleg-policy');
    expect(screen).toContain('deleg-policy-test');
    expect(screen).toContain("t('deleg.policy_title')");
    const ar = read('apps/web/src/i18n/ar.json');
    const en = read('apps/web/src/i18n/en.json');
    for (const key of ['policy_title', 'policy_hint', 'policy_enabled', 'policy_max_days',
      'policy_allow_full', 'policy_allow_redelegate', 'policy_notify', 'policy_reason',
      'policy_saved', 'policy_save', 'policy_test_ok', 'policy_test', 'policy_reset_done', 'policy_reset']) {
      expect(ar).toContain(`"${key}"`);
      expect(en).toContain(`"${key}"`);
    }
    expect(ar).toContain('سياسة التفويض والإنابة');
    expect(ar).toContain('اختبار جاف');
  });
});
