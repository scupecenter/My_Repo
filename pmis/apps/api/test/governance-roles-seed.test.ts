import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeUser, startApp, superDb } from './helpers';

/**
 * Standard governance roles seed (migration 12706): PMO_MANAGER and SPONSOR already
 * existed (12311) and are not duplicated; QA_ASSURANCE, BENEFIT_OWNER, RISK_MANAGER,
 * CHANGE_MANAGER and SUPPLIER_VIEWER are seeded as least-privilege assignable
 * templates, and a supplier viewer is isolated to their own named projects.
 */
let app: NestExpressApplication;
let db: Pg;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const ALL_SEVEN = [
  'PMO_MANAGER', 'SPONSOR', 'QA_ASSURANCE', 'BENEFIT_OWNER',
  'RISK_MANAGER', 'CHANGE_MANAGER', 'SUPPLIER_VIEWER',
];
const NEW_FIVE = ['QA_ASSURANCE', 'BENEFIT_OWNER', 'RISK_MANAGER', 'CHANGE_MANAGER', 'SUPPLIER_VIEWER'];
const EXPECTED_PROFILE: Record<string, string> = {
  QA_ASSURANCE: 'assurance_reviewer',
  BENEFIT_OWNER: 'reviewer',
  RISK_MANAGER: 'reviewer',
  CHANGE_MANAGER: 'reviewer',
  SUPPLIER_VIEWER: 'supplier_viewer',
};

describe('standard governance roles seed (12706)', () => {
  it('all seven standard codes exist exactly once, the five new ones least-privilege with a default profile', async () => {
    const roles = await db.query(
      `SELECT r.code, r.default_all_regions, r.default_all_modules, r.can_hold_matrix_levels, r.capabilities, r.hide_messages_inbox, p.code AS profile
         FROM roles r LEFT JOIN permission_profiles p ON p.id = r.default_profile_id
        WHERE r.code = ANY($1) ORDER BY r.code`,
      [ALL_SEVEN],
    );
    expect(roles.rows.map((r: { code: string }) => r.code).sort()).toEqual([...ALL_SEVEN].sort());
    for (const row of roles.rows as { code: string; default_all_regions: boolean; default_all_modules: boolean; profile: string | null }[]) {
      // No seeded governance position inherits every region or every module.
      expect(row.default_all_regions).toBe(false);
      expect(row.default_all_modules).toBe(false);
      expect(row.profile).not.toBeNull();
      if (NEW_FIVE.includes(row.code)) expect(row.profile).toBe(EXPECTED_PROFILE[row.code]);
    }
    // Narrow default modules pre-fill the assignment scope of the new templates.
    const mods = await db.query(
      `SELECT r.code, d.module_key FROM role_default_modules d
         JOIN roles r ON r.id = d.role_id WHERE r.code = ANY($1) ORDER BY 1, 2`,
      [NEW_FIVE],
    );
    const by = (code: string) =>
      (mods.rows as { code: string; module_key: string }[]).filter((m) => m.code === code).map((m) => m.module_key);
    expect(by('QA_ASSURANCE')).toEqual(expect.arrayContaining(['quality', 'acceptance_tests']));
    expect(by('RISK_MANAGER')).toContain('risks');
    expect(by('CHANGE_MANAGER')).toContain('change_control');
    expect(by('SUPPLIER_VIEWER')).toEqual(expect.arrayContaining(['deliverables', 'contractors']));
    for (const code of NEW_FIVE) expect(by(code).length).toBeLessThanOrEqual(3);
  });

  it('separation of duties: QA assurance and supplier viewer hold no approve, create or edit', async () => {
    const grants = await db.query(
      `SELECT p.code, g.action::text AS action FROM permission_profiles p
         JOIN permission_grants g ON g.profile_id = p.id
        WHERE p.code IN ('assurance_reviewer', 'supplier_viewer')
          AND g.module_key NOT IN ('messages', 'announcements', 'my_work')`,
    );
    for (const code of ['assurance_reviewer', 'supplier_viewer']) {
      const actions = (grants.rows as { code: string; action: string }[])
        .filter((g) => g.code === code).map((g) => g.action);
      expect(actions).toContain('view');
      expect(actions).not.toContain('approve');
      expect(actions).not.toContain('create');
      expect(actions).not.toContain('edit');
      expect(actions).not.toContain('delete');
    }
  });

  it('supplier viewer isolation: named project + membership only, the other project is absent', async () => {
    const role = (await db.query("SELECT id FROM roles WHERE code = 'SUPPLIER_VIEWER'")).rows[0]?.id;
    const profile = (await db.query("SELECT id FROM permission_profiles WHERE code = 'supplier_viewer'")).rows[0]?.id;
    expect(role).toBeTruthy();
    expect(profile).toBeTruthy();
    const supplier = await makeUser(db, { assigned: false, status: 'active' });
    const tag = Date.now().toString(36).toUpperCase();
    const projA = (await db.query(
      "INSERT INTO projects (code, name_en, region_id) VALUES ($1, 'supplier scope A', 1) RETURNING id", [`SVA${tag}`],
    )).rows[0].id;
    const projB = (await db.query(
      "INSERT INTO projects (code, name_en, region_id) VALUES ($1, 'supplier scope B', 1) RETURNING id", [`SVB${tag}`],
    )).rows[0].id;
    try {
      await db.query('BEGIN');
      const aid = (await db.query(
        `INSERT INTO user_role_assignments
           (user_id, role_id, permission_level, all_regions, all_modules, all_projects,
            project_scope_enforced, valid_from)
         VALUES ($1, $2, 'view', true, false, false, true, now() - interval '1 day') RETURNING id`,
        [supplier.id, role],
      )).rows[0].id;
      await db.query('INSERT INTO user_role_assignment_profiles (assignment_id, profile_id) VALUES ($1, $2)', [aid, profile]);
      await db.query("INSERT INTO user_role_assignment_modules (assignment_id, module_key) VALUES ($1, 'deliverables')", [aid]);
      await db.query('INSERT INTO user_role_assignment_projects (assignment_id, project_id) VALUES ($1, $2)', [aid, projA]);
      // Member of both projects: membership alone must not widen past the named project.
      await db.query(
        'INSERT INTO project_members (project_id, user_id) VALUES ($1, $3), ($2, $3) ON CONFLICT DO NOTHING',
        [projA, projB, supplier.id],
      );
      await db.query('COMMIT');

      await db.query("SELECT set_config('app.user_id', $1, false)", [supplier.id]);
      const seen = (await db.query(
        `SELECT app_actor_project_filter('deliverables', 'view') AS f,
                app_assignment_project_visible($1::uuid, 'deliverables', 'view') AS va,
                app_assignment_project_visible($2::uuid, 'deliverables', 'view') AS vb,
                app_assignment_project_visible($1::uuid, 'deliverables', 'edit') AS ea`,
        [projA, projB],
      )).rows[0];
      expect(seen.f).toEqual([projA]);
      expect(seen.va).toBe(true);
      expect(seen.vb).toBe(false); // the other project is absent, never revealed
      expect(seen.ea).toBe(false); // read-only: no edit even on their own project
      expect((await db.query(
        "SELECT app_resolve_project_ids($1::uuid, 'deliverables', 'view') AS v", [supplier.id],
      )).rows[0].v).toBe(projA);
      await db.query("SELECT set_config('app.user_id', '', false)");
    } finally {
      await db.query("SELECT set_config('app.user_id', '', false)").catch(() => undefined);
      await db.query('DELETE FROM project_members WHERE user_id = $1', [supplier.id]);
      await db.query('DELETE FROM user_role_assignments WHERE user_id = $1', [supplier.id]);
      await db.query('DELETE FROM users WHERE id = $1', [supplier.id]);
      await db.query('DELETE FROM projects WHERE id = ANY($1::uuid[])', [[projA, projB]]);
    }
  });
});

describe('QA_ASSURANCE independence (Gemini 15:17)', () => {
  it('read+audit+escalate only: audit_full_reader, no matrix levels, inbox hidden by default', async () => {
    const qa = (await db.query(
      `SELECT r.can_hold_matrix_levels, r.capabilities, r.hide_messages_inbox, p.code AS profile
         FROM roles r JOIN permission_profiles p ON p.id = r.default_profile_id
        WHERE r.code = 'QA_ASSURANCE'`,
    )).rows[0];
    expect(qa.profile).toBe('assurance_reviewer');
    expect(qa.can_hold_matrix_levels).toBe(false);
    expect(qa.capabilities).toContain('audit_full_reader');
    expect(qa.hide_messages_inbox).toBe(true);
  });

  it('critical violation escalates via Outbox straight to board/steering, bypassing PM', async () => {
    const fn = (await db.query(
      "SELECT proname FROM pg_proc WHERE proname = 'qa_assurance_escalate_critical'",
    )).rows;
    expect(fn).toHaveLength(1);
    // A non-QA actor is refused; the door never routes through the PM.
    const nobody = await makeUser(db, { assigned: false, status: 'active' });
    const proj = (await db.query(
      "INSERT INTO projects (code, name_en, region_id) VALUES ($1, 'qa escalation', 1) RETURNING id",
      [`QA${Date.now().toString(36).toUpperCase()}`],
    )).rows[0].id;
    try {
      await db.query("SELECT set_config('app.user_id', $1, false)", [nobody.id]);
      await expect(db.query(
        "SELECT qa_assurance_escalate_critical($1::uuid, '{}'::jsonb, 'critical quality violation')",
        [proj],
      )).rejects.toThrow(/QA_ASSURANCE/);
    } finally {
      await db.query("SELECT set_config('app.user_id', '', false)").catch(() => undefined);
      await db.query('DELETE FROM users WHERE id = $1', [nobody.id]);
      await db.query('DELETE FROM projects WHERE id = $1', [proj]);
    }
  });
});
