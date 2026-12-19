import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newSite } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G, regCell } from './reg-helpers';
import { actor, plainAdmin, type Actor } from './wf-helpers';

/**
 * 12431: the PMO assignment inside the system. PMO chooses the executor from its agreed
 * positions (settings), the chosen executor drafts in the system, PMO issues/uploads the
 * assignment in the system and closes the request; the printed letter is a copy only.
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

const R = 7;
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

async function givePosition(userId: string, code: string): Promise<void> {
  await db.query(
    `INSERT INTO user_role_assignments (user_id, role_id, valid_from)
     SELECT $1, id, now() FROM roles WHERE code = $2`,
    [userId, code],
  );
}

describe('PMO assignment in the system (12431)', () => {
  it('settings, registry declaration, fields and doors exist with the agreed positions', async () => {
    const s = await db.query(`SELECT value FROM settings WHERE key = 'pmo.assignment.settings'`);
    expect(s.rows).toHaveLength(1);
    expect(s.rows[0].value).toMatchObject({
      enabled: true, print_only_letter: true, require_uploaded_copy: true,
      issuer_position_codes: ['PMO_MANAGER'],
    });
    expect(s.rows[0].value.executor_position_codes).toEqual(
      expect.arrayContaining(['PMO_COORDINATOR', 'PMO_ANALYST', 'PROJ_SUPPORT']));
    const reg = await db.query(
      `SELECT key FROM settings_registry WHERE key = 'pmo.assignment.settings'`).catch(() => null);
    if (reg) expect(reg.rows).toHaveLength(1);
    const fields = await db.query(
      `SELECT code FROM register_fields WHERE register_key = 'permits_hse' AND code LIKE 'assignment_%'`);
    expect(fields.rows.map((r: { code: string }) => r.code)).toEqual(expect.arrayContaining([
      'assignment_state', 'assignment_executor_user_id', 'assignment_draft_text',
      'assignment_issued_by_user_id', 'assignment_uploaded_at', 'assignment_closed_by_user_id',
    ]));
    const fns = await db.query(
      `SELECT proname FROM pg_proc WHERE proname LIKE 'pmo_assignment_%'`);
    expect(fns.rows.map((r: { proname: string }) => r.proname)).toEqual(expect.arrayContaining([
      'pmo_assignment_choose_executor', 'pmo_assignment_save_draft',
      'pmo_assignment_issue', 'pmo_assignment_close', 'pmo_assignment_json',
    ]));
  });

  it('PMO chooses, the chosen executor drafts, PMO issues and closes; others are refused', async () => {
    const pmo: Actor = await plainAdmin(app, db);
    const executor: Actor = await actor(app, db, { regions: [R], modules: null });
    const other: Actor = await actor(app, db, { regions: [R], modules: null });
    const engineer: Actor = await actor(app, db, { regions: [R], modules: null });
    const carEntry: Actor = await actor(app, db, {
      level: 'entry', grants: G('car_dispatcher', 'view', 'create', 'edit'), regions: [R], modules: null,
    });
    await givePosition(pmo.user.id, 'PMO_MANAGER');
    await givePosition(executor.user.id, 'PMO_COORDINATOR');
    await givePosition(other.user.id, 'PMO_ANALYST');
    await db.query(`UPDATE document_types SET is_active = true WHERE code = 'assignment_letter'`);
    await regCell(db, 'car_dispatcher', R, 'entry', { user: [carEntry.user.id] });
    await regCell(db, 'permits_hse', R, 'entry', { user: [carEntry.user.id] });
    const site = await newSite(db, R);
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, levels_required, data, created_by, level_opened_at)
       VALUES (gen_random_uuid(), 'permits_hse_te', NULL, $1, $2, false, 2, '{"permit_type": "civil", "status": "Applied", "request_kind": "access_permit"}'::jsonb, $3, now())`,
      [site.id, R, pmo.user.id],
    );

    const trip = await pmo.api.call('post', '/field-trips', {
      site_id: site.id, task_id: null, engineer_user_ids: [engineer.user.id],
      from_date: inDays(3), to_date: inDays(5), vehicle: false, advance: false,
      letter: true, reason: 'inspection', note: null,
    });
    expect(trip.status).toBe(201);
    const recordId = trip.body.site_requests[0].record_id as string;
    const base = `/field-trips/assignment/${recordId}`;

    const got = await pmo.api.call('get', base);
    expect(got.status).toBe(200);
    expect(got.body.state).toBe('requested');
    expect(got.body.work_type).toMatchObject({ en: 'Inspection visit' });
    expect(got.body.reason).toBe('inspection');
    expect(got.body.draft_template).toContain('Inspection visit');
    expect(got.body.eligible_executors.map((x: { user_id: string }) => x.user_id))
      .toContain(executor.user.id);

    // A non-issuer cannot choose, and PMO cannot choose outside the agreed positions.
    expect((await executor.api.call('post', `${base}/choose-executor`,
      { executor_user_id: executor.user.id, position_code: 'PMO_COORDINATOR' })).status).toBe(403);
    expect((await pmo.api.call('post', `${base}/choose-executor`,
      { executor_user_id: engineer.user.id, position_code: 'PMO_COORDINATOR' })).status).toBe(422);

    const chosen = await pmo.api.call('post', `${base}/choose-executor`,
      { executor_user_id: executor.user.id, position_code: 'PMO_COORDINATOR' });
    expect(chosen.status).toBe(200);
    expect(chosen.body).toMatchObject({ state: 'drafting', executor_user_id: executor.user.id });

    // Only the chosen executor drafts; another agreed position is refused.
    expect((await other.api.call('post', `${base}/draft`, { draft_text: 'not mine' })).status).toBe(403);
    const drafted = await executor.api.call('post', `${base}/draft`,
      { draft_text: 'Assignment: inspect the site and report to PMO.' });
    expect(drafted.status).toBe(200);
    expect(drafted.body.state).toBe('ready');

    // PMO alone issues and closes; closing waits for the uploaded signed copy.
    expect((await executor.api.call('post', `${base}/issue`, {})).status).toBe(403);
    const issued = await pmo.api.call('post', `${base}/issue`, {});
    expect(issued.status).toBe(200);
    expect(issued.body).toMatchObject({ state: 'issued', issued_by_user_id: pmo.user.id });
    expect(issued.body.stamp).toMatchObject({ issuer_position: 'PMO_MANAGER' });
    expect(issued.body.stamp.fingerprint).toBeTruthy();
    expect(issued.body.plan.assignment).toMatchObject({ state: 'issued', complete: false });
    expect(issued.body.plan.all_complete).toBe(false);
    // No separate manual close: issue+stamp+upload closes by itself (here after the copy).

    const slot = await db.query(
      `SELECT sl.id FROM document_slots sl JOIN document_types dt ON dt.id = sl.doc_type_id
       JOIN register_records r ON r.entity_id = sl.register_entity_id
       WHERE dt.code = 'assignment_letter' AND r.id = $1`, [recordId]);
    expect(slot.rows).toHaveLength(1);
    await db.query(
      `INSERT INTO document_files (slot_id, file_group_id, original_name, stored_name, storage_key, mime_type, size_bytes, sha256, uploaded_by)
       VALUES ($1, gen_random_uuid(), 'letter.pdf', 'letter.pdf', $2, 'application/pdf', 10, 'x', $3)`,
      [slot.rows[0].id, `pmo-assignment/${Date.now()}`, pmo.user.id],
    );
    const closed = await pmo.api.call('get', base);
    expect(closed.body.state).toBe('closed');
    expect(closed.body.uploaded_at).toBeTruthy();
    expect(closed.body).toMatchObject({ state: 'closed', closed_by_user_id: pmo.user.id });
    expect(closed.body.returned_to_plan_at).toBeTruthy();
    expect(closed.body.plan.assignment).toMatchObject({ state: 'closed', complete: true, returned_to_plan: true });
    expect(closed.body.plan.all_complete).toBe(true);
    const dots = await pmo.api.call('get', `/field-trips/status?site_id=${site.id}`);
    expect(dots.body.letter).toMatchObject({ state: 'green', assignment_state: 'closed', returned_to_plan: true });
  });
});
