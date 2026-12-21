import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, addAssignment, plainAdmin, type Actor } from './wf-helpers';

/**
 * Migration 12527 (carrier #1399): the PMO cycle over the Daily Plan. A plan row declares its needs
 * (vehicle / custody / assignment); generating on plan approval creates the unified Request to the PMO,
 * routed to the specialist inside the PMO; only the specialist completes, the assignment draft is
 * prepared inside the system and the PMO alone approves, issues, raises and closes; closing reflects
 * on the plan row. Region 6; synthetic site/project only.
 */
const REGION = 6;
const DATE = '2026-12-21';
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor; let planner: Actor; let approver: Actor; let dispatcher: Actor; let advisor: Actor;
let support: Actor; let pmo: Actor; let engineer: Actor; let outsider: Actor;
let siteId: string; let projectId: string;
type J = Record<string, any>;

async function withRole(a: Actor, code: string): Promise<Actor> {
  const r = await db.query('SELECT id FROM roles WHERE code = $1', [code]);
  expect(r.rows.length, `role ${code} seeded`).toBe(1);
  await addAssignment(db, a.user.id, { roleId: r.rows[0].id, level: 'entry', regions: null, modules: null });
  return a;
}
const createdCells: string[] = [];
const addedAssignees: [string, string][] = [];
async function cell(level: number, userId: string): Promise<void> {
  // Share the region-6 Daily Plan cells with daily-plan.test.ts without owning them:
  // remember exactly what this suite created so afterAll can hand the grid back
  // (that suite inserts its cells unconditionally and must not hit a duplicate).
  let c = await db.query(`SELECT id FROM matrix_cells WHERE register_key = 'daily_plan' AND level = $1 AND region_id = $2 ORDER BY id DESC LIMIT 1`, [level, REGION]);
  if (!c.rows[0]) {
    c = await db.query(
      `INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at)
       VALUES ('daily_plan', $1, 'any_one', $2, false, now()) RETURNING id`,
      [level, REGION],
    );
    createdCells.push(c.rows[0].id);
  }
  const ins = await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user', $2) ON CONFLICT DO NOTHING`, [c.rows[0].id, userId]);
  if (ins.rowCount) addedAssignees.push([c.rows[0].id, userId]);
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  const mk = () => actor(app, db, { level: 'entry', regions: [REGION], grants: [['sites', 'view'], ['sites', 'edit']] });
  planner = await mk(); approver = await mk(); engineer = await mk(); outsider = await mk();
  dispatcher = await withRole(await mk(), 'FLEET_DISPATCHER');
  advisor = await withRole(await mk(), 'FIN_OFFICER');
  support = await withRole(await mk(), 'PROJ_SUPPORT');
  pmo = await withRole(await mk(), 'PMO_MANAGER');
  await cell(1, planner.user.id);
  await cell(3, approver.user.id);
  const wf = await db.query('SELECT id FROM workflow_definitions WHERE version = 1');
  const code = `PMO${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  const proj = await db.query(`INSERT INTO projects (code, name_en) VALUES ($1, $2) RETURNING id`, [code, `Project ${code} (synthetic)`]);
  projectId = proj.rows[0].id;
  const site = await db.query(
    `INSERT INTO sites (site_code, owner_site_id, name, region_id, workflow_version_id, delivery_scenario, overall_status, project_id, updated_at)
     VALUES ($1, $2, $3, $4, $5, 'new_build', 'in_progress', $6, now()) RETURNING id`,
    [code, `OWN-${code}`, `Site ${code}`, REGION, wf.rows[0].id, projectId],
  );
  siteId = site.rows[0].id;
  const cfg = await admin.api.call('get', '/settings/pmo-cycle');
  const put = await admin.api.call('put', '/settings/pmo-cycle',
    { reason: 'activate PMO cycle (synthetic)', enabled: true, routing: { vehicle: 'FLEET_DISPATCHER', advance: 'FIN_ADVISOR', assignment: 'PROJ_SUPPORT' } },
    { 'if-match': `"${cfg.body.version}"` });
  expect(put.status).toBe(200);
});
afterAll(async () => {
  for (const [cellId, userId] of addedAssignees) {
    await db.query(`DELETE FROM matrix_cell_assignees WHERE cell_id = $1 AND kind = 'user' AND ref_id = $2`, [cellId, userId]);
  }
  for (const cellId of createdCells) {
    await db.query(`DELETE FROM matrix_cells WHERE id = $1
      AND NOT EXISTS (SELECT 1 FROM matrix_cell_assignees WHERE cell_id = $1)`, [cellId]);
  }
  await db.end(); await app.close();
});

describe('the PMO cycle over the Daily Plan (12527)', () => {
  it('generates the unified requests on approval, routes to the specialists, and is idempotent', async () => {
    const needs = await planner.api.call('post', `/daily-plans/${DATE}/regions/${REGION}/sites/${siteId}/needs`, {
      vehicle: true, advance: true, assignment: true, engineer_user_ids: [engineer.user.id],
      visit_reason: 'installation', advance_amount: 500, from_date: DATE, to_date: DATE,
    });
    expect(needs.status).toBe(200);
    expect(needs.body.project_id).toBe(projectId);
    const gen = await approver.api.call('post', `/daily-plans/${DATE}/regions/${REGION}/generate-requests`, {});
    expect(gen.status, JSON.stringify(gen.body)).toBe(200);
    expect(gen.body.generated).toBe(3);
    const again = await approver.api.call('post', `/daily-plans/${DATE}/regions/${REGION}/generate-requests`, {});
    expect(again.body.generated).toBe(0);
    const list = await pmo.api.call('get', '/pmo-requests');
    const mine = (list.body as J[]).filter((r) => r.site_id === siteId);
    expect(mine.map((r) => r.kind).sort()).toEqual(['advance', 'assignment', 'vehicle']);
    expect(mine.every((r) => r.status === 'in_preparation' && r.project_id === projectId)).toBe(true);
    // the vehicle / custody register drafts carry the request and the project
    for (const kind of ['vehicle', 'advance']) {
      const r = mine.find((x) => x.kind === kind) as J;
      const rec = await db.query('SELECT data FROM register_records WHERE id = $1', [r.register_record_id]);
      expect(rec.rows[0].data.pmo_request_id).toBe(r.id);
      expect(rec.rows[0].data.project_id).toBe(projectId);
    }
    // PLAN14-09: central Notifications, authorized recipients only -- the routed specialist is
    // notified through the one writer; an outsider with no relation gets no notice at all.
    const vehicle = mine.find((x) => x.kind === 'vehicle') as J;
    const notices = async (userId: string) => (await db.query(
      `SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND kind = 'pmo_request' AND body = $2`,
      [userId, vehicle.id])).rows[0].n as number;
    expect(await notices(dispatcher.user.id)).toBe(1);
    expect(await notices(outsider.user.id)).toBe(0);
    expect(await notices(engineer.user.id)).toBe(0);
    const dash = await pmo.api.call('get', '/pmo-requests/dashboard');
    expect(dash.body.at_car_dispatcher).toBeGreaterThanOrEqual(1);
    expect(dash.body.at_financial_advisor).toBeGreaterThanOrEqual(1);
  });

  it('only the specialist completes; only the PMO closes; rejection needs a reason', async () => {
    const list = await pmo.api.call('get', '/pmo-requests');
    const vehicle = (list.body as J[]).find((r) => r.site_id === siteId && r.kind === 'vehicle') as J;
    const bad = await outsider.api.call('post', `/pmo-requests/${vehicle.id}/transition`, { action: 'complete' });
    expect(bad.status).toBe(403);
    const noReason = await dispatcher.api.call('post', `/pmo-requests/${vehicle.id}/transition`, { action: 'reject' });
    expect(noReason.status).toBe(422);
    // no real evidence yet (booking still requested, no vehicle): completion is refused
    const noEvidence = await dispatcher.api.call('post', `/pmo-requests/${vehicle.id}/transition`, { action: 'complete' });
    expect(noEvidence.status).toBe(422);
    // a reserved booking re-pointed at another project is not this request's evidence
    await db.query(`UPDATE register_records SET data = data || '{"vehicle_id":"veh-1","booking_state":"reserved","project_id":"00000000-0000-4000-8000-000000000001"}'::jsonb WHERE id = $1`, [vehicle.register_record_id]);
    expect((await dispatcher.api.call('post', `/pmo-requests/${vehicle.id}/transition`, { action: 'complete' })).status).toBe(422);
    await db.query(`UPDATE register_records SET data = jsonb_set(data, '{project_id}', to_jsonb($2::text)) WHERE id = $1`, [vehicle.register_record_id, projectId]);
    // evidence missing the site generation always writes is refused (fail-closed), as is another site
    await db.query(`UPDATE register_records SET data = data - 'site_id' WHERE id = $1`, [vehicle.register_record_id]);
    expect((await dispatcher.api.call('post', `/pmo-requests/${vehicle.id}/transition`, { action: 'complete' })).status).toBe(422);
    await db.query(`UPDATE register_records SET data = jsonb_set(data, '{site_id}', to_jsonb($2::text)) WHERE id = $1`, [vehicle.register_record_id, projectId]);
    expect((await dispatcher.api.call('post', `/pmo-requests/${vehicle.id}/transition`, { action: 'complete' })).status).toBe(422);
    await db.query(`UPDATE register_records SET data = jsonb_set(data, '{site_id}', to_jsonb($2::text)) WHERE id = $1`, [vehicle.register_record_id, siteId]);
    const done = await dispatcher.api.call('post', `/pmo-requests/${vehicle.id}/transition`, { action: 'complete' });
    expect(done.body.status).toBe('executed');
    const badClose = await dispatcher.api.call('post', `/pmo-requests/${vehicle.id}/transition`, { action: 'close' });
    expect(badClose.status).toBe(403);
    const closed = await pmo.api.call('post', `/pmo-requests/${vehicle.id}/transition`, { action: 'close' });
    expect(closed.body.status).toBe('closed_pmo');
    // the plan engineer (not the planner/requester) is notified centrally on completion/close
    const engNotices = (await db.query(
      `SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND kind = 'pmo_request' AND body = $2`,
      [engineer.user.id, vehicle.id])).rows[0].n as number;
    expect(engNotices).toBeGreaterThanOrEqual(1);
    // replay closes nothing twice and duplicates nothing
    expect((await dispatcher.api.call('post', `/pmo-requests/${vehicle.id}/transition`, { action: 'complete' })).status).not.toBe(200);
    expect((await pmo.api.call('post', `/pmo-requests/${vehicle.id}/transition`, { action: 'close' })).status).not.toBe(200);
    const vehicleRows = await db.query('SELECT count(*)::int n FROM pmo_requests WHERE id = $1 AND state = $2', [vehicle.id, 'closed_pmo']);
    expect(vehicleRows.rows[0].n).toBe(1);
    const advance = (list.body as J[]).find((r) => r.site_id === siteId && r.kind === 'advance') as J;
    expect((await advisor.api.call('post', `/pmo-requests/${advance.id}/transition`, { action: 'complete' })).status).toBe(422); // not disbursed yet
    // disbursed to another custodian is not this engineer's custody evidence
    await db.query(`UPDATE register_records SET data = data || '{"advance_state":"disbursed"}'::jsonb || jsonb_build_object('custodian_user_id', $2::text) WHERE id = $1`, [advance.register_record_id, outsider.user.id]);
    expect((await advisor.api.call('post', `/pmo-requests/${advance.id}/transition`, { action: 'complete' })).status).toBe(422);
    // evidence missing the custodian generation always writes is refused too (fail-closed)
    await db.query(`UPDATE register_records SET data = data - 'custodian_user_id' WHERE id = $1`, [advance.register_record_id]);
    expect((await advisor.api.call('post', `/pmo-requests/${advance.id}/transition`, { action: 'complete' })).status).toBe(422);
    await db.query(`UPDATE register_records SET data = jsonb_set(data, '{custodian_user_id}', to_jsonb($2::text)) WHERE id = $1`, [advance.register_record_id, engineer.user.id]);
    // PLAN14-03: disbursed state alone is not evidence -- each of the five disbursement
    // fields must be present on the record itself at complete/close time. Removing any one
    // (as a later settlement edit could) refuses completion; zero amount refuses too.
    const proof: Record<string, unknown> = {
      disbursed_amount: 500, disbursed_date: DATE, payment_method: 'cash',
      payment_ref: 'PAY-SYNTHETIC-1', payment_proof: 'proof-synthetic-1',
    };
    await db.query(`UPDATE register_records SET data = data || $2::jsonb WHERE id = $1`,
      [advance.register_record_id, JSON.stringify(proof)]);
    for (const field of Object.keys(proof)) {
      await db.query(`UPDATE register_records SET data = data - $2 WHERE id = $1`, [advance.register_record_id, field]);
      expect((await advisor.api.call('post', `/pmo-requests/${advance.id}/transition`, { action: 'complete' })).status,
        `missing ${field} refuses completion`).toBe(422);
      await db.query(`UPDATE register_records SET data = jsonb_set(data, ARRAY[$2], $3::jsonb) WHERE id = $1`,
        [advance.register_record_id, field, JSON.stringify(proof[field])]);
    }
    await db.query(`UPDATE register_records SET data = jsonb_set(data, '{disbursed_amount}', '0'::jsonb) WHERE id = $1`, [advance.register_record_id]);
    expect((await advisor.api.call('post', `/pmo-requests/${advance.id}/transition`, { action: 'complete' })).status).toBe(422);
    await db.query(`UPDATE register_records SET data = jsonb_set(data, '{disbursed_amount}', '500'::jsonb) WHERE id = $1`, [advance.register_record_id]);
    expect((await advisor.api.call('post', `/pmo-requests/${advance.id}/transition`, { action: 'complete' })).body.status).toBe('executed');
    // emptying a proof field after completion also refuses the PMO close
    await db.query(`UPDATE register_records SET data = data - 'payment_ref' WHERE id = $1`, [advance.register_record_id]);
    expect((await pmo.api.call('post', `/pmo-requests/${advance.id}/transition`, { action: 'close' })).status).toBe(422);
    await db.query(`UPDATE register_records SET data = jsonb_set(data, '{payment_ref}', '"PAY-SYNTHETIC-1"'::jsonb) WHERE id = $1`, [advance.register_record_id]);
    expect((await pmo.api.call('post', `/pmo-requests/${advance.id}/transition`, { action: 'close' })).body.status).toBe('closed_pmo');
  });

it('rejection returns to the planner without freezing; regeneration opens exactly one new attempt', async () => {
    const list = await pmo.api.call('get', '/pmo-requests?kind=assignment');
    const asg = (list.body as J[]).find((r) => r.site_id === siteId && r.kind === 'assignment') as J;
    expect(asg).toBeTruthy(); // the Assignment inbox is this one list, kind-filtered
    const rejected = await pmo.api.call('post', `/pmo-requests/${asg.id}/transition`, { action: 'reject', reason: 'gap in the draft (synthetic)' });
    expect(rejected.body.status).toBe('returned_for_gap');
    const row = await db.query(
      `SELECT r.requests_state FROM daily_plan_rows r JOIN daily_plans p ON p.id = r.plan_id
       WHERE p.region_id = $1 AND p.plan_date = $2 AND r.site_id = $3`, [REGION, DATE, siteId]);
    expect(row.rows[0].requests_state).toBe('in_progress'); // not frozen, not finished
    const gen = await approver.api.call('post', `/daily-plans/${DATE}/regions/${REGION}/generate-requests`, {});
    expect(gen.body.generated).toBe(1); // exactly one new attempt, the closed kinds never duplicate
    const again = await approver.api.call('post', `/daily-plans/${DATE}/regions/${REGION}/generate-requests`, {});
    expect(again.body.generated).toBe(0);
    // PLAN14-04: escalate the (regenerated) assignment to ONE Issue in the one issues
    // register, idempotent on reason+context; a different reason is an independent Issue.
    const open = ((await pmo.api.call('get', '/pmo-requests?kind=assignment')).body as J[])
      .find((r) => r.site_id === siteId && r.status === 'in_preparation') as J;
    expect(open).toBeTruthy();
    expect((await outsider.api.call('post', `/pmo-requests/${open.id}/transition`,
      { action: 'escalate', reason: 'no engineer available (synthetic)' })).status).toBe(403);
    expect((await support.api.call('post', `/pmo-requests/${open.id}/transition`, { action: 'escalate' })).status).toBe(422);
    const esc = await support.api.call('post', `/pmo-requests/${open.id}/transition`,
      { action: 'escalate', reason: 'No engineer available (synthetic)', body: 'Site visit blocked' });
    expect(esc.status).toBe(200);
    expect(esc.body.escalated).toBe(true);
    expect(esc.body.issue_entity_id).toBeTruthy();
    const issueRows = async () => (await db.query(
      `SELECT entity_id, data FROM register_records
        WHERE register_key = 'issues' AND data ->> 'pmo_request_id' = $1 AND state <> 'voided'
          AND NOT EXISTS (SELECT 1 FROM register_records n WHERE n.entity_id = register_records.entity_id AND n.version_no > register_records.version_no)`,
      [open.id])).rows as J[];
    let issues = await issueRows();
    expect(issues.length).toBe(1);
    const issue = issues[0] as J;
    expect(issue.entity_id).toBe(esc.body.issue_entity_id);
    expect(issue.data.pending_issue).toContain('No engineer available');
    expect(issue.data.raised_date).toBeTruthy();
    expect(issue.data.issue_status).toBeTruthy();
    expect(issue.data.owner).toBe(support.user.id);
    expect(issue.data.project_id).toBe(projectId);
    // the same cause/context again (case/spacing aside) is the same Issue: no duplicate,
    // no second event
    const evBefore = (await db.query('SELECT count(*)::int n FROM pmo_request_events WHERE request_id = $1', [open.id])).rows[0].n;
    const replay = await support.api.call('post', `/pmo-requests/${open.id}/transition`,
      { action: 'escalate', reason: '  no engineer   available (synthetic) ', body: 'site visit blocked' });
    expect(replay.status).toBe(200);
    expect(replay.body.escalated).toBe(false);
    expect(replay.body.issue_entity_id).toBe(esc.body.issue_entity_id);
    expect((await issueRows()).length).toBe(1);
    expect((await db.query('SELECT count(*)::int n FROM pmo_request_events WHERE request_id = $1', [open.id])).rows[0].n).toBe(evBefore);
    // a different reason is an independent incident with its own Issue
    const other = await pmo.api.call('post', `/pmo-requests/${open.id}/transition`,
      { action: 'escalate', reason: 'Permit missing (synthetic)', body: 'Site visit blocked' });
    expect(other.body.escalated).toBe(true);
    expect(other.body.issue_entity_id).not.toBe(esc.body.issue_entity_id);
    issues = await issueRows();
    expect(issues.length).toBe(2);
    const listed = ((await pmo.api.call('get', '/pmo-requests?kind=assignment')).body as J[])
      .find((r) => r.id === open.id) as J;
    expect(listed.issue_ids.length).toBe(2);
  });

  it('the assignment draft is prepared inside the system; the PMO alone approves, issues and closes', async () => {
    const list = await pmo.api.call('get', '/pmo-requests');
    const asg = (list.body as J[]).find((r) => r.site_id === siteId && r.kind === 'assignment') as J;
    const badDraft = await outsider.api.call('post', `/pmo-requests/${asg.id}/transition`, { action: 'submit_draft', body: 'x' });
    expect(badDraft.status).toBe(403);
    const draft = await support.api.call('post', `/pmo-requests/${asg.id}/transition`, { action: 'submit_draft', body: 'Engineer assignment (synthetic).' });
    expect(draft.body.status).toBe('ready_to_issue');
    // PLAN14-09: retrying the identical submission is the same event -- no second event row,
    // no second notification to the requester.
    const evBefore = (await db.query('SELECT count(*)::int n FROM pmo_request_events WHERE request_id = $1', [asg.id])).rows[0].n;
    const ntBefore = (await db.query(
      `SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND kind = 'pmo_request' AND body = $2`,
      [planner.user.id, asg.id])).rows[0].n;
    const retry = await support.api.call('post', `/pmo-requests/${asg.id}/transition`, { action: 'submit_draft', body: 'Engineer assignment (synthetic).' });
    expect(retry.status).toBe(200);
    expect(retry.body.status).toBe('ready_to_issue');
    expect((await db.query('SELECT count(*)::int n FROM pmo_request_events WHERE request_id = $1', [asg.id])).rows[0].n).toBe(evBefore);
    expect((await db.query(
      `SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND kind = 'pmo_request' AND body = $2`,
      [planner.user.id, asg.id])).rows[0].n).toBe(ntBefore);
    expect((await support.api.call('post', `/pmo-requests/${asg.id}/transition`, { action: 'approve' })).status).toBe(403);
    expect((await pmo.api.call('post', `/pmo-requests/${asg.id}/transition`, { action: 'approve' })).body.status).toBe('ready_to_issue');
    const draftRow = await db.query('SELECT status, body FROM pmo_assignment_drafts WHERE request_id = $1', [asg.id]);
    expect(draftRow.rows[0].status).toBe('approved');
    // an approved draft is never overwritten by a later submission (the recorded decision stands)
    const overwrite = await support.api.call('post', `/pmo-requests/${asg.id}/transition`, { action: 'submit_draft', body: 'Changed after approval.' });
    expect(overwrite.status).not.toBe(200);
    const draftAfter = await db.query('SELECT status, body FROM pmo_assignment_drafts WHERE request_id = $1', [asg.id]);
    expect(draftAfter.rows[0]).toEqual(draftRow.rows[0]);
    expect((await pmo.api.call('post', `/pmo-requests/${asg.id}/transition`, { action: 'issue' })).body.status).toBe('issued');
    const letter = await pmo.api.call('get', `/pmo-requests/${asg.id}/letter`);
    // the letter does not leak to an actor with no relation to the request
    expect((await outsider.api.call('get', `/pmo-requests/${asg.id}/letter`)).status).toBe(404);
    const outsiderList = await outsider.api.call('get', '/pmo-requests');
    expect((outsiderList.body as J[]).some((r) => r.site_id === siteId)).toBe(false);
    expect(letter.body.letter_text).toContain('issued by the PMO');
    expect(letter.body.letter_text).toContain('PMO stamp:');
    const sealed = await db.query('SELECT sealed_ref FROM pmo_requests WHERE id = $1', [asg.id]);
    expect(sealed.rows[0].sealed_ref).toBe(`PMO-SEAL:${asg.id}`);
    // PLAN14-03: issued state alone is not evidence -- explicit draft approval and the exact
    // sealed document reference are checked at close; removing either refuses it.
    await db.query('UPDATE pmo_assignment_drafts SET approved_at = NULL WHERE request_id = $1', [asg.id]);
    expect((await pmo.api.call('post', `/pmo-requests/${asg.id}/transition`, { action: 'close' })).status).toBe(422);
    await db.query('UPDATE pmo_assignment_drafts SET approved_at = clock_timestamp() WHERE request_id = $1', [asg.id]);
    await db.query(`UPDATE pmo_requests SET sealed_ref = 'PMO-SEAL:other' WHERE id = $1`, [asg.id]);
    expect((await pmo.api.call('post', `/pmo-requests/${asg.id}/transition`, { action: 'close' })).status).toBe(422);
    await db.query('UPDATE pmo_requests SET sealed_ref = $2 WHERE id = $1', [asg.id, `PMO-SEAL:${asg.id}`]);
    expect((await pmo.api.call('post', `/pmo-requests/${asg.id}/transition`, { action: 'close' })).body.status).toBe('closed_pmo');
    // closing reflected on the plan row and completed the cycle
    const row = await db.query(
      `SELECT r.requests_state, p.cycle_completed_at FROM daily_plan_rows r JOIN daily_plans p ON p.id = r.plan_id
       WHERE p.region_id = $1 AND p.plan_date = $2 AND r.site_id = $3`, [REGION, DATE, siteId]);
    expect(row.rows[0].requests_state).toBe('closed');
    expect(row.rows[0].cycle_completed_at).toBeTruthy();
    const events = await db.query('SELECT count(*)::int n FROM pmo_request_events WHERE request_id = $1', [asg.id]);
    expect(events.rows[0].n).toBeGreaterThanOrEqual(4);
  });

  it('routing is settings only', async () => {
    const cur = await admin.api.call('get', '/settings/pmo-cycle');
    expect(cur.body.routing.vehicle).toBe('FLEET_DISPATCHER');
    const put = await admin.api.call('put', '/settings/pmo-cycle',
      { reason: 'routing proof (synthetic)', routing: { vehicle: 'FLEET_DISPATCHER', advance: 'FIN_ADVISOR', assignment: 'PROJ_SUPPORT' } },
      { 'if-match': `"${cur.body.version}"` });
    expect(put.status).toBe(200);
    expect(put.body.version).toBe(cur.body.version + 1);
  });

  it('specialist eligibility combines the role assignment with the request project scope (#1257)', async () => {
    const scoped = await db.query(
      `SELECT count(*)::int n FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'user_role_assignments'
         AND column_name IN ('all_projects', 'project_scope_enforced')`);
    const covers = async (project: string) => (await db.query(
      'SELECT public.pmo_cycle_is_specialist_for($1, $2, $3) AS ok', [dispatcher.user.id, 'vehicle', project])).rows[0].ok;
    expect(await covers(projectId)).toBe(true);
    if (scoped.rows[0].n !== 2) return; // 12312 not landed yet: the role rule alone applies
    const code = `PMO${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const other = (await db.query('INSERT INTO projects (code, name_en) VALUES ($1, $2) RETURNING id',
      [code, `Project ${code} (synthetic)`])).rows[0].id;
    const asg = await db.query(
      `SELECT ua.id FROM user_role_assignments ua JOIN roles r ON r.id = ua.role_id
       WHERE ua.user_id = $1 AND r.code = 'FLEET_DISPATCHER'`, [dispatcher.user.id]);
    expect(asg.rows.length).toBe(1);
    await db.query(
      `BEGIN;
       INSERT INTO user_role_assignment_projects (assignment_id, project_id) VALUES ('${asg.rows[0].id}', '${other}')
         ON CONFLICT DO NOTHING;
       UPDATE user_role_assignments SET project_scope_enforced = true, all_projects = false WHERE id = '${asg.rows[0].id}';
       COMMIT;`);
    try {
      // named for the other project only: not the specialist of this project's request,
      // neither in the list nor in a transition
      expect(await covers(projectId)).toBe(false);
      expect(await covers(other)).toBe(true);
      const list = await dispatcher.api.call('get', '/pmo-requests');
      expect((list.body as J[]).some((r) => r.site_id === siteId)).toBe(false);
      const vehicle = ((await pmo.api.call('get', '/pmo-requests')).body as J[])
        .find((r) => r.site_id === siteId && r.kind === 'vehicle') as J;
      expect((await dispatcher.api.call('post', `/pmo-requests/${vehicle.id}/transition`, { action: 'complete' })).status).toBe(403);
    } finally {
      await db.query('UPDATE user_role_assignments SET project_scope_enforced = false WHERE id = $1', [asg.rows[0].id]);
      await db.query('DELETE FROM user_role_assignment_projects WHERE assignment_id = $1', [asg.rows[0].id]);
    }
    expect(await covers(projectId)).toBe(true);
  });

  it('Civil inspection is a partial need and TE its own discipline; completing all releases the plan and the next day opens', async () => {
    const mkSite = async () => {
      const wf = await db.query('SELECT id FROM workflow_definitions WHERE version = 1');
      const code = `PMO${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      const s = await db.query(
        `INSERT INTO sites (site_code, owner_site_id, name, region_id, workflow_version_id, delivery_scenario, overall_status, project_id, updated_at)
         VALUES ($1, $2, $3, $4, $5, 'new_build', 'in_progress', $6, now()) RETURNING id`,
        [code, `OWN-${code}`, `Site ${code}`, REGION, wf.rows[0].id, projectId]);
      return s.rows[0].id as string;
    };
    const civilSite = await mkSite(); const teSite = await mkSite();
    const DAY2 = '2026-12-22'; const DAY3 = '2026-12-23';
    // an unknown discipline is refused before anything is written
    const bad = await planner.api.call('post', `/daily-plans/${DAY2}/regions/${REGION}/sites/${civilSite}/needs`,
      { assignment: true, discipline: 'xx', visit_reason: 'inspection', engineer_user_ids: [engineer.user.id] });
    expect(bad.status).toBe(422);
    // Civil, inspection only: a partial need -- assignment alone, no vehicle, no custody
    const civil = await planner.api.call('post', `/daily-plans/${DAY2}/regions/${REGION}/sites/${civilSite}/needs`,
      { vehicle: false, advance: false, assignment: true, discipline: 'civil', visit_reason: 'inspection',
        engineer_user_ids: [engineer.user.id], from_date: DAY2, to_date: DAY2 });
    expect(civil.status).toBe(200);
    // TE: vehicle alone under its own discipline
    const te = await planner.api.call('post', `/daily-plans/${DAY2}/regions/${REGION}/sites/${teSite}/needs`,
      { vehicle: true, advance: false, assignment: false, discipline: 'te', visit_reason: 'installation',
        engineer_user_ids: [engineer.user.id], from_date: DAY2, to_date: DAY2 });
    expect(te.status).toBe(200);
    const gen = await approver.api.call('post', `/daily-plans/${DAY2}/regions/${REGION}/generate-requests`, {});
    expect(gen.status, JSON.stringify(gen.body)).toBe(200);
    expect(gen.body.generated).toBe(2); // exactly the declared needs, nothing invented
    const list = (await pmo.api.call('get', '/pmo-requests')).body as J[];
    const civilReqs = list.filter((r) => r.site_id === civilSite);
    const teReqs = list.filter((r) => r.site_id === teSite);
    expect(civilReqs.map((r) => r.kind)).toEqual(['assignment']);
    expect((civilReqs[0] as J).discipline).toBe('civil');
    expect((civilReqs[0] as J).visit_reason).toBe('inspection');
    expect(teReqs.map((r) => r.kind)).toEqual(['vehicle']);
    expect((teReqs[0] as J).discipline).toBe('te');
    expect([...civilReqs, ...teReqs].some((r) => r.kind === 'advance')).toBe(false);
    // close the Civil assignment through draft -> PMO approve/issue/seal -> close
    const asg = civilReqs[0] as J;
    expect((await support.api.call('post', `/pmo-requests/${asg.id}/transition`,
      { action: 'submit_draft', body: 'Civil inspection assignment (synthetic).' })).body.status).toBe('ready_to_issue');
    expect((await pmo.api.call('post', `/pmo-requests/${asg.id}/transition`, { action: 'approve' })).status).toBe(200);
    expect((await pmo.api.call('post', `/pmo-requests/${asg.id}/transition`, { action: 'issue' })).body.status).toBe('issued');
    expect((await pmo.api.call('post', `/pmo-requests/${asg.id}/transition`, { action: 'close' })).body.status).toBe('closed_pmo');
    // close the TE vehicle on reserved-booking evidence for the same project/site
    const veh = teReqs[0] as J;
    await db.query(`UPDATE register_records SET data = data || '{"vehicle_id":"veh-te","booking_state":"reserved"}'::jsonb WHERE id = $1`,
      [veh.register_record_id]);
    expect((await dispatcher.api.call('post', `/pmo-requests/${veh.id}/transition`, { action: 'complete' })).body.status).toBe('executed');
    expect((await pmo.api.call('post', `/pmo-requests/${veh.id}/transition`, { action: 'close' })).body.status).toBe('closed_pmo');
    // every request closed: both rows closed, the plan cycle completed, the engineer notified
    const rows = await db.query(
      `SELECT r.site_id, r.requests_state, p.cycle_completed_at FROM daily_plan_rows r
       JOIN daily_plans p ON p.id = r.plan_id
       WHERE p.region_id = $1 AND p.plan_date = $2 AND r.site_id IN ($3, $4)`, [REGION, DAY2, civilSite, teSite]);
    expect(rows.rows.length).toBe(2);
    expect(rows.rows.every((r: J) => r.requests_state === 'closed' && r.cycle_completed_at)).toBe(true);
    for (const id of [asg.id, veh.id]) {
      const n = (await db.query(
        `SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND kind = 'pmo_request' AND body = $2`,
        [engineer.user.id, id])).rows[0].n as number;
      expect(n).toBeGreaterThanOrEqual(1);
    }
    // the released plan does not freeze the next day: a fresh Civil inspection opens and generates once
    const next = await planner.api.call('post', `/daily-plans/${DAY3}/regions/${REGION}/sites/${civilSite}/needs`,
      { assignment: true, discipline: 'civil', visit_reason: 'inspection', engineer_user_ids: [engineer.user.id] });
    expect(next.status).toBe(200);
    const gen3 = await approver.api.call('post', `/daily-plans/${DAY3}/regions/${REGION}/generate-requests`, {});
    expect(gen3.body.generated).toBe(1);
    const again3 = await approver.api.call('post', `/daily-plans/${DAY3}/regions/${REGION}/generate-requests`, {});
    expect(again3.body.generated).toBe(0);
  });
});
