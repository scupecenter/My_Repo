import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, grantProfile, makeAdmin, makeUser, superDb } from './helpers';

/**
 * 12085 items 1-3: one activation contract (creation always draft, general
 * edit cannot activate, is_active derived from the activation decision,
 * switcher/board/list/detail/metrics read the same contract), PLC
 * stage/WBS/milestone relations through the one registry, a gate decision
 * emitted to the one automation intake with deduped redelivery, and the
 * board/detail reconciliation contract (explicit ref_date +
 * definition_version + excluded reasons).
 */
let db: PgClient; let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe('plc activation, relations and rollup contract (12085)', () => {
  it('keeps an approved-inactive project out of switcher/board/metrics until the activation decision', async () => {
    await db.query('BEGIN');
    const sponsor = await makeUser(db, { status: 'active' });
    const stranger = await makeUser(db, { status: 'active' });
    await grantProfile(db, sponsor.id, [['deliverables', 'view'], ['deliverables', 'edit'],
      ['deliverables', 'approve'], ['approvals', 'approve'], ['dashboard', 'view']]);
    const code = `ACT-${randomBytes(3).toString('hex').toUpperCase()}`;

    // Creation is always a draft: a direct active insert is refused, and a
    // draft insert derives is_active=false whatever the caller claims.
    await db.query('SAVEPOINT direct_active');
    await expect(db.query(
      `INSERT INTO projects (code, name_en, status, is_active) VALUES ($1, 'Direct active', 'active', true)`,
      [`${code}-X`])).rejects.toThrow(/created as a draft/);
    await db.query('ROLLBACK TO SAVEPOINT direct_active');
    const project = (await db.query(
      `INSERT INTO projects (code, name_en, status, is_active) VALUES ($1, 'Activation contract', 'draft', true)
       RETURNING id, status, is_active`, [code])).rows[0];
    expect(project.status).toBe('draft');
    expect(project.is_active).toBe(false);
    await db.query('INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)',
      [project.id, sponsor.id]);

    // The general edit cannot activate it either.
    await db.query('SAVEPOINT general_edit');
    await expect(db.query(
      `UPDATE projects SET status = 'active' WHERE id = $1`, [project.id]))
      .rejects.toThrow(/general edit cannot activate/);
    await db.query('ROLLBACK TO SAVEPOINT general_edit');

    // Approved but not activated: the package exists, the project is draft.
    const pkg = (await db.query(
      `INSERT INTO plc22_initiation_packages (project_id, code, status, created_by)
       VALUES ($1, $2, 'approved_inactive', $3) RETURNING id`,
      [project.id, code, adminId])).rows[0];
    await db.query(
      `INSERT INTO plc22_initiation_assignments (package_id, user_id, role_code, is_primary)
       VALUES ($1, $2, 'executive_sponsor', true)`, [pkg.id, sponsor.id]);

    await beginAs(db, sponsor.id);
    const directory = (await db.query('SELECT project_directory_json() AS j')).rows[0].j;
    expect(directory.projects.map((p: { id: string }) => p.id)).not.toContain(project.id);
    const excluded = (await db.query('SELECT pmo_rollup_excluded_projects() AS j')).rows[0].j;
    expect(excluded).toContainEqual(expect.objectContaining({
      id: project.id, reason: 'not_activated:draft' }));
    const list = (await db.query('SELECT pmo_projects_json($1) AS j', [adminId])).rows[0].j;
    const listed = list.projects.find((p: { id: string }) => p.id === project.id);
    const detail = (await db.query('SELECT pmo_project_json($1, $2) AS j',
      [project.id, adminId])).rows[0].j;
    expect(listed).toMatchObject({ status: 'draft', is_active: false, activation_state: 'not_activated' });
    expect(detail).toMatchObject({ status: listed.status, is_active: listed.is_active,
      activation_state: listed.activation_state });

    // Metrics count activated projects only and declare the exclusion.
    await beginAs(db, adminId);
    const metrics = (await db.query(
      `SELECT pmo_metrics_compute('all', DATE '2026-12-14') AS j`)).rows[0].j;
    expect(metrics.ref_date).toBe('2026-12-14');
    expect(typeof metrics.definition_version).toBe('number');
    expect(metrics.excluded_projects).toContainEqual(expect.objectContaining({
      id: project.id, reason: 'not_activated:draft' }));

    // Relations: stage, WBS package and milestone link to their project
    // through the registry; cross-project and stranger links are refused;
    // a changed evidence version re-opens review.
    const records: Record<string, string> = {};
    for (const kind of ['stage', 'wbs_package', 'milestone']) {
      records[kind] = (await db.query(
        `INSERT INTO plc22_records (item_code, kind, owner_id, project_code, title)
         VALUES ('PLC-061', $1, $2, $3, $4) RETURNING id`,
        [kind, sponsor.id, code, `${kind} record`])).rows[0].id;
    }
    await beginAs(db, sponsor.id);
    for (const kind of ['stage', 'wbs_package', 'milestone']) {
      const linked = (await db.query(
        'SELECT plc_project_relation_link($1, $2, $3, NULL, $4) AS j',
        [project.id, kind, records[kind], 'link to project'])).rows[0].j;
      expect(linked).toMatchObject({ linked: true, kind, pinned_version: 1,
        re_review_required: false });
      // A repeated request creates no second link.
      const again = (await db.query(
        'SELECT plc_project_relation_link($1, $2, $3, NULL, $4) AS j',
        [project.id, kind, records[kind], 'link to project'])).rows[0].j;
      expect(again.inserted).toBe(false);
    }
    const linkCount = (await db.query(
      `SELECT count(*)::int AS n FROM record_links WHERE to_kind = 'project' AND to_id = $1`,
      [project.id])).rows[0].n;
    expect(linkCount).toBe(3);

    const foreign = (await db.query(
      `INSERT INTO plc22_records (item_code, kind, owner_id, project_code, title)
       VALUES ('PLC-061', 'stage', $1, 'OTHER-PROJECT', 'foreign stage') RETURNING id`,
      [sponsor.id])).rows[0];
    await db.query('SAVEPOINT cross_project');
    await expect(db.query('SELECT plc_project_relation_link($1, $2, $3) AS j',
      [project.id, 'stage', foreign.id])).rejects.toThrow(/another project/);
    await db.query('ROLLBACK TO SAVEPOINT cross_project');

    await beginAs(db, stranger.id);
    await db.query('SAVEPOINT stranger_link');
    await expect(db.query('SELECT plc_project_relation_link($1, $2, $3) AS j',
      [project.id, 'stage', records.stage])).rejects.toThrow(/outside your scope|edit on deliverables/);
    await db.query('ROLLBACK TO SAVEPOINT stranger_link');

    await db.query('UPDATE plc22_records SET version = version + 1 WHERE id = $1',
      [records.stage]);
    await beginAs(db, sponsor.id);
    const reReview = (await db.query(
      'SELECT plc_project_relation_link($1, $2, $3, $4, $5) AS j',
      [project.id, 'stage', records.stage, 1, 'evidence changed'])).rows[0].j;
    expect(reReview).toMatchObject({ pinned_version: 2, re_review_required: true,
      status: 'linked_re_review_required' });

    // Activation: the same project id now appears in the switcher by
    // membership, and leaves the excluded list.
    const activated = (await db.query(
      'SELECT plc22_initiation_activate($1, $2) AS j',
      [pkg.id, 'activate after approval'])).rows[0].j;
    expect(activated.status).toBe('active');
    expect(activated.project_id).toBe(project.id);
    const row = (await db.query(
      'SELECT status, is_active FROM projects WHERE id = $1', [project.id])).rows[0];
    expect(row).toEqual({ status: 'active', is_active: true });
    const directoryAfter = (await db.query('SELECT project_directory_json() AS j')).rows[0].j;
    expect(directoryAfter.projects.map((p: { id: string }) => p.id)).toContain(project.id);
    const excludedAfter = (await db.query('SELECT pmo_rollup_excluded_projects() AS j')).rows[0].j;
    expect(excludedAfter.find((p: { id: string }) => p.id === project.id)?.reason)
      .not.toMatch(/^not_activated/);

    // Gate decision + automation: intake and outbox on, the decision is
    // saved once, its event lands in the outbox once, and a redelivery of
    // the same occurrence creates no second outbox row or decision.
    await db.query(
      `UPDATE settings SET value = value || '{"enabled":true,"event_intake":true,"outbox":true}'::jsonb
        WHERE key = 'automation.orchestration'`);
    await beginAs(db, adminId);
    const saved = (await db.query('SELECT plc_gate_decision_record($1::jsonb) AS j',
      [JSON.stringify({
        gate_key: 'idea', subject_kind: 'project', subject_id: project.id,
        decision: 'go', note: 'Gate decision for the activation contract',
        evidence: { problem_statement: 'p', sponsor_named: 's',
          idea_screened: 'i', sponsor_confirmed: 'c' },
      })])).rows[0].j;
    expect(saved.decision.id).toBeTruthy();
    expect(saved.occurrence_key).toBe(`gate-decision:${saved.decision.id}`);
    const outbox = await db.query(
      'SELECT status FROM automation_event_outbox WHERE dedupe_key = $1',
      [saved.occurrence_key]);
    expect(outbox.rows).toHaveLength(1);

    const redelivered = (await db.query(
      'SELECT plc_gate_event_redeliver($1) AS j', [saved.decision.id])).rows[0].j;
    expect(redelivered.automation.status).toBe('duplicate');
    const outboxAfter = await db.query(
      'SELECT count(*)::int AS n FROM automation_event_outbox WHERE dedupe_key = $1',
      [saved.occurrence_key]);
    expect(outboxAfter.rows[0].n).toBe(1);
    const decisions = await db.query(
      'SELECT count(*)::int AS n FROM pmo_stage_gate_decisions WHERE id = $1',
      [saved.decision.id]);
    expect(decisions.rows[0].n).toBe(1);

    await db.query('ROLLBACK');
  });
});
