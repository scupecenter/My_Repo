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
    `INSERT INTO user_role_assignments (user_id, role_id, valid_from, all_regions, all_modules)
     SELECT $1, id, now(), true, true FROM roles WHERE code = $2`,
    [userId, code],
  );
}

describe('PMO assignment in the system (12431)', () => {
  it('settings, registry declaration, fields and doors exist with the agreed positions', async () => {
    const s = await db.query(`SELECT value FROM settings WHERE key = 'pmo.assignment.settings'`);
    expect(s.rows).toHaveLength(1);
    expect(s.rows[0].value).toMatchObject({
      enabled: true, print_only_letter: true, require_uploaded_copy: false,
      issuer_position_codes: ['PMO_MANAGER'],
    });
    expect(s.rows[0].value.executor_position_codes).toEqual(
      expect.arrayContaining(['PMO_COORDINATOR', 'PMO_ANALYST', 'PROJ_SUPPORT']));
    const reg = await db.query(
      `SELECT key, default_value, validation FROM settings_registry WHERE key = 'pmo.assignment.settings'`).catch(() => null);
    if (reg) {
      expect(reg.rows).toHaveLength(1);
      // 9995 declares the exact seed default on a fresh install, link included (12528).
      expect(reg.rows[0].default_value.link_unified_request).toBe(true);
      expect(reg.rows[0].validation.required_keys).toContain('link_unified_request');
    }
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

    // One register, two perspectives, no leakage: an outsider with no PMO
    // position and no permits_hse region view reads neither the record nor
    // the central hub; the plan engineer reads their own record.
    const outsider: Actor = await actor(app, db, { regions: [R], modules: null });
    expect((await outsider.api.call('get', base)).status).toBe(403);
    expect((await outsider.api.call('get', '/field-trips/assignment-hub')).status).toBe(403);
    expect((await engineer.api.call('get', base)).status).toBe(200);
    // Born closed / direct link-field edits are refused in the database:
    // PMO alone closes, and the unified link is door-written only.
    await expect(db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, levels_required, data, created_by, level_opened_at)
       VALUES (gen_random_uuid(), 'permits_hse', NULL, $1, $2, false, 2,
         '{"request_kind": "assignment_letter", "assignment_state": "closed"}'::jsonb, $3, now())`,
      [site.id, R, outsider.user.id],
    )).rejects.toThrow();
    // Born drafting with a forged executor/draft is refused: born requested only,
    // PMO chooses the executor through its door.
    await expect(db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, levels_required, data, created_by, level_opened_at)
       VALUES (gen_random_uuid(), 'permits_hse', NULL, $1, $2, false, 2,
         '{"request_kind": "assignment_letter", "assignment_state": "drafting",
           "assignment_executor_user_id": "00000000-0000-4000-8000-000000000098",
           "assignment_draft_text": "forged"}'::jsonb, $3, now())`,
      [site.id, R, outsider.user.id],
    )).rejects.toThrow();
    await expect(db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, levels_required, data, created_by, level_opened_at)
       VALUES (gen_random_uuid(), 'permits_hse', NULL, $1, $2, false, 2,
         '{"request_kind": "assignment_letter", "assignment_state": "requested",
           "assignment_draft_text": "forged"}'::jsonb, $3, now())`,
      [site.id, R, outsider.user.id],
    )).rejects.toThrow();
    // The doors refuse a non-uuid id with 422, never a cast error.
    for (const door of ['choose-executor', 'draft', 'issue', 'close']) {
      expect((await pmo.api.call('post', `/field-trips/assignment/not-a-uuid/${door}`, {})).status).toBe(422);
    }
    await expect(db.query(
      `UPDATE register_records SET data = data || '{"pmo_request_id": "00000000-0000-4000-8000-000000000099"}'::jsonb
       WHERE id = $1`, [recordId],
    )).rejects.toThrow();
    // Flipping request_kind away (then back) must not smuggle a forged
    // closed state past the guard into the unified-request sync.
    await expect(db.query(
      `UPDATE register_records
       SET data = (data - 'request_kind') || '{"assignment_state": "closed"}'::jsonb
       WHERE id = $1`, [recordId],
    )).rejects.toThrow();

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

    // PMO alone issues: issue + stamp + upload in the system closes by itself
    // (Ahmed 08:44-08:47), returns to the site plan executed and closed; the
    // printed letter is a copy only and no signed paper copy is required.
    expect((await executor.api.call('post', `${base}/issue`, {})).status).toBe(403);
    const issued = await pmo.api.call('post', `${base}/issue`, {});
    expect(issued.status).toBe(200);
    expect(issued.body).toMatchObject({ state: 'closed', issued_by_user_id: pmo.user.id,
      closed_by_user_id: pmo.user.id });
    expect(issued.body.stamp).toMatchObject({ issuer_position: 'PMO_MANAGER' });
    expect(issued.body.stamp.fingerprint).toBeTruthy();
    expect(issued.body.returned_to_plan_at).toBeTruthy();
    expect(issued.body.plan.assignment).toMatchObject({ state: 'closed', complete: true, returned_to_plan: true });
    expect(issued.body.plan.all_complete).toBe(true);

    const closed = await pmo.api.call('get', base);
    expect(closed.body).toMatchObject({ state: 'closed', closed_by_user_id: pmo.user.id });
    expect(closed.body.returned_to_plan_at).toBeTruthy();
    expect(closed.body.plan.all_complete).toBe(true);
    const hub = await pmo.api.call('get', '/field-trips/assignment-hub');
    expect(hub.status).toBe(200);
    expect(hub.body).toMatchObject({ hub: 'assignment_hub', owner: 'PMO', screen: '/assignment-hub', dashboard_display_only: true });
    expect(hub.body.counters.closed).toBeGreaterThanOrEqual(1);
    const item = hub.body.items.find((x: { record_id: string }) => x.record_id === recordId);
    expect(item).toMatchObject({ state: 'closed', reason: 'inspection' });
    expect(item.next_owner).toMatchObject({ kind: 'none', action: 'returned_to_plan' });
    expect(item.plan.all_complete).toBe(true);
    expect(item.links).toMatchObject({ hub: '/assignment-hub', car_hub: '/registers/car_dispatcher', financial_hub: '/finance-hub' });
    expect(typeof hub.body.relations.car_hub.available_vehicles).toBe('number');
    expect(typeof hub.body.relations.car_hub.reserved_vehicles).toBe('number');
    expect(hub.body.relations.dashboard).toMatchObject({ display_only: true, cards_open_hub: '/assignment-hub' });
    const dots = await pmo.api.call('get', `/field-trips/status?site_id=${site.id}`);
    expect(dots.body.letter).toMatchObject({ state: 'green', assignment_state: 'closed', returned_to_plan: true });
  });

  it('12528: the unified assignment request links to the one hub record; the hub act closes it', async () => {
    const fields = await db.query(
      `SELECT code FROM register_fields WHERE register_key = 'permits_hse'
        AND code IN ('pmo_request_id', 'project_id', 'pmo_request_state')`);
    expect(fields.rows).toHaveLength(3);
    const idx = await db.query(
      `SELECT indexname FROM pg_indexes WHERE indexname = 'register_records_assignment_pmo_request_uidx'`);
    expect(idx.rows).toHaveLength(1);
    const hasRequests = await db.query(`SELECT to_regclass('public.pmo_requests') AS t`);
    const pmo: Actor = await plainAdmin(app, db);
    await givePosition(pmo.user.id, 'PMO_MANAGER');
    if (!hasRequests.rows[0].t) {
      // This carrier alone (before #1399 in the sequence): guarded no-op.
      const link = await pmo.api.call('post',
        '/field-trips/assignment-link/00000000-0000-4000-8000-000000000001', {});
      expect(link.status).toBe(200);
      expect(link.body).toMatchObject({ linked: false, available: false });
      return;
    }
    const executor: Actor = await actor(app, db, { regions: [R], modules: null });
    const support: Actor = await actor(app, db, { regions: [R], modules: null });
    const engineer: Actor = await actor(app, db, { regions: [R], modules: null });
    const outsider: Actor = await actor(app, db, { regions: [R], modules: null });
    await givePosition(executor.user.id, 'PMO_COORDINATOR');
    await givePosition(support.user.id, 'PROJ_SUPPORT');
    const site = await newSite(db, R);
    const mkProject = async () => {
      const code = `LNK${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      const r = await db.query(
        `INSERT INTO projects (code, name_en) VALUES ($1, $2) RETURNING id`,
        [code, `Project ${code} (synthetic)`]);
      return r.rows[0].id as string;
    };
    const projectA = await mkProject();
    const projectB = await mkProject();
    await db.query(`UPDATE sites SET project_id = $1 WHERE id = $2`, [projectA, site.id]);
    const mkRequest = async (projectId: string) => {
      const r = await db.query(
        `INSERT INTO pmo_requests (kind, state, site_id, project_id, region_id, requester_id,
           executor_position, engineer_user_id, reason, source_key, visit_reason, from_date, to_date)
         VALUES ('assignment', 'in_preparation', $1, $2, $3, $4, 'PROJ_SUPPORT', $5,
           'Plan need: assignment', $6, 'inspection', $7, $8) RETURNING id, register_record_id`,
        [site.id, projectId, R, engineer.user.id, engineer.user.id,
         `link-test:${Math.random().toString(36).slice(2)}`, inDays(3), inDays(5)]);
      return r.rows[0] as { id: string; register_record_id: string | null };
    };
    // Generation links exactly one assignment_letter record, idempotently.
    const req = await mkRequest(projectA);
    expect(req.register_record_id).toBeTruthy();
    const rec = await db.query(`SELECT data FROM register_records WHERE id = $1`, [req.register_record_id]);
    expect(rec.rows[0].data).toMatchObject({
      request_kind: 'assignment_letter', pmo_request_id: req.id, project_id: projectA,
      assignment_state: 'requested', engineer_user_id: engineer.user.id,
    });
    expect((await outsider.api.call('post', `/field-trips/assignment-link/${req.id}`, {})).status).toBe(403);
    const relink = await pmo.api.call('post', `/field-trips/assignment-link/${req.id}`, {});
    expect(relink.status).toBe(200);
    expect(relink.body).toMatchObject({ linked: true, created: false, record_id: req.register_record_id });
    const count = await db.query(
      `SELECT count(*)::int n FROM register_records WHERE register_key = 'permits_hse'
        AND data ->> 'request_kind' = 'assignment_letter' AND data ->> 'pmo_request_id' = $1`, [req.id]);
    expect(count.rows[0].n).toBe(1);
    // A cross-project link is refused, never leaked.
    await expect(mkRequest(projectB)).rejects.toThrow();
    // The hub act alone completes and closes the unified request.
    const base = `/field-trips/assignment/${req.register_record_id}`;
    expect((await pmo.api.call('post', `${base}/choose-executor`,
      { executor_user_id: executor.user.id, position_code: 'PMO_COORDINATOR' })).status).toBe(200);
    expect((await executor.api.call('post', `${base}/draft`,
      { draft_text: 'Assignment: inspect the site and report to PMO.' })).status).toBe(200);
    const issued = await pmo.api.call('post', `${base}/issue`, {});
    expect(issued.status).toBe(200);
    expect(issued.body.state).toBe('closed');
    const after = await db.query(
      `SELECT state, locked, closed_by FROM pmo_requests WHERE id = $1`, [req.id]);
    expect(after.rows[0]).toMatchObject({ state: 'closed_pmo', locked: true, closed_by: pmo.user.id });
    const draftRow = await db.query(
      `SELECT status, letter_text FROM pmo_assignment_drafts WHERE request_id = $1`, [req.id]);
    expect(draftRow.rows[0].status).toBe('issued');
    expect(draftRow.rows[0].letter_text).toContain('inspect the site');
    const events = await db.query(
      `SELECT count(*)::int n FROM pmo_request_events WHERE request_id = $1 AND to_state = 'closed_pmo'`, [req.id]);
    expect(events.rows[0].n).toBe(1);
    const got = await pmo.api.call('get', base);
    expect(got.body.unified_request).toMatchObject({ id: req.id, state: 'closed_pmo', locked: true });
    // Reverse doors (12527) mirror onto the same one record.
    const req2 = await mkRequest(projectA);
    expect(req2.register_record_id).toBeTruthy();
    expect((await support.api.call('post', `/pmo-requests/${req2.id}/transition`,
      { action: 'submit_draft', body: 'Engineer assignment (synthetic).' })).body.status).toBe('ready_to_issue');
    expect((await pmo.api.call('post', `/pmo-requests/${req2.id}/transition`, { action: 'approve' })).status).toBe(200);
    expect((await pmo.api.call('post', `/pmo-requests/${req2.id}/transition`, { action: 'issue' })).body.status).toBe('issued');
    expect((await pmo.api.call('post', `/pmo-requests/${req2.id}/transition`, { action: 'close' })).body.status).toBe('closed_pmo');
    const rec2 = await db.query(`SELECT data FROM register_records WHERE id = $1`, [req2.register_record_id]);
    expect(rec2.rows[0].data).toMatchObject({
      assignment_state: 'closed', pmo_request_id: req2.id, project_id: projectA,
      assignment_draft_text: 'Engineer assignment (synthetic).',
    });
    expect(rec2.rows[0].data.assignment_stamp.fingerprint).toBeTruthy();
    expect(rec2.rows[0].data.assignment_stamp.issuer_position).toBe('PMO_MANAGER');
    expect(rec2.rows[0].data.assignment_returned_to_plan_at).toBeTruthy();
  });
});
