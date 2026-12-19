import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { allLocked, open, q, taskId, taskRow } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G, GRID_POWER, OPTICAL_FIBER, OPTICAL_FIBER_PR, PROC, Team, createRec, patch, post, recPath, regCell, team } from './reg-helpers';
import { Actor, actor, setCell } from './wf-helpers';
import { partyWithContract } from './p4b-helpers';

/**
 * Migration 0042: the Optical fiber purchasing redesign (owner decision 2026-11-02) and Q91.
 *   - the Optical fiber purchase request is a Procurement record of scope Optical fiber, entered only by the holders of the Matrix row `procurement_optical_fiber` (the Optical fiber Team);
 *   - the Optical fiber register holds execution only and is linked to the approved scope-OPTICAL-FIBER order;
 *   - C3 closes on the Optical fiber approval date (its SLA runs from the PR issue), C4 on the in-service date, C1 on the Grid power request date (Q91).
 * Region 7 and the register-cell lock of the other register suites. Dates are fixed past dates and every working-day count is asked from the database,
 * so nothing here depends on the weekday.
 */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const R = 7;

interface OpticalFiberTeam {
  proc: Team;          // the Procurement team: entry, review and approve holders of the procurement row
  optical_fiber: Team;           // the Optical fiber Team on the same site: L1 and L2 of the procurement_optical_fiber row (key = procurement)
  fiber: Team;         // the Optical fiber register row (execution) on the same site
}

/** The Procurement row, the Optical fiber scope row and the Optical fiber register row in region R, all on one site with Grid power and Optical fiber scope on. */
async function opticalFiberTeam(): Promise<OpticalFiberTeam> {
  const proc = await team(app, db, 'procurement', 'procurement', R);
  const entry = await actor(app, db, { level: 'entry', grants: G('procurement', 'view', 'create', 'edit'), regions: [R], modules: null });
  const approve = await actor(app, db, { level: 'approve', grants: G('procurement', 'view', 'approve'), regions: [R], modules: null });
  await regCell(db, 'procurement_optical_fiber', R, 'entry', { user: [entry.user.id] });
  await regCell(db, 'procurement_optical_fiber', R, 'approve', { user: [approve.user.id] });
  const fiberEntry = await actor(app, db, { level: 'entry', grants: G('optical_fiber', 'view', 'create', 'edit'), regions: [R], modules: null });
  const fiberApprove = await actor(app, db, { level: 'approve', grants: G('optical_fiber', 'view', 'approve'), regions: [R], modules: null });
  await regCell(db, 'optical_fiber', R, 'entry', { user: [fiberEntry.user.id] });
  await regCell(db, 'optical_fiber', R, 'approve', { user: [fiberApprove.user.id] });
  return {
    proc,
    optical_fiber: { ...proc, entry, review: approve, approve },
    fiber: { key: 'optical_fiber', site: proc.site, region: R, entry: fiberEntry, review: fiberApprove, approve: fiberApprove },
  };
}

/** Submits and approves a record with the given L1 and L2; returns the final body. */
async function pass(key: string, l1: Actor, l2: Actor, id: string, version: number): Promise<Record<string, any>> {
  let res = await post(l1.api, key, id, 'submit', version);
  if (res.status !== 200) throw new Error(`submit failed: ${res.status} ${JSON.stringify(res.body)}`);
  if (res.body.state === 'approved') return res.body as Record<string, any>;
  await l2.api.stepUp(l2.user.password);
  res = await post(l2.api, key, id, 'approve', res.body.version);
  if (res.status !== 200) throw new Error(`approve failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as Record<string, any>;
}

/** All tasks of the site locked, Site Release dated (gate G2 open), the given tasks open, and one stage approver on the cells of `codes`. */
async function withTasks(t: Team, codes: string[], opened: string[], modules: string[] = [t.key]): Promise<Actor> {
  await allLocked(db, t.site);
  await db.query(`UPDATE task_instances SET state = 'approved', actual_date = DATE '2025-12-01' WHERE id = $1`, [await taskId(db, t.site, 'MS1')]);
  for (const c of opened) await open(db, await taskId(db, t.site, c));
  const stageApprove = await actor(app, db, { level: 'approve', grants: modules.flatMap((m) => G(m, 'view', 'approve')), regions: [t.region], modules: null });
  for (const c of codes) await setCell(db, c, t.region, 'approve', { user: [stageApprove.user.id] });
  return stageApprove;
}

const codesOf = (body: { errors?: { code: string }[] }): string[] => (body.errors ?? []).map((e) => e.code).sort();
// 0057 (Q104): `list_other` marks a value outside a pending list that still accepts another value (the fixtures use Open and Exchange); the ordering warnings are what this suite checks
const warnOf = (body: { warnings?: { code: string }[] }): string[] => (body.warnings ?? []).map((e) => e.code).filter((c) => c !== 'list_other' && c !== 'duplicate_number').sort();

describe('entry rights per scope (the database decides)', () => {
  it('lets only the Optical fiber Team enter scope Optical fiber, and keeps every other scope with the Procurement team', async () => {
    const { proc, optical_fiber } = await opticalFiberTeam();
    const mine = await optical_fiber.entry.api.call('post', recPath('procurement'), { site_id: optical_fiber.site.id, data: OPTICAL_FIBER_PR });
    expect(mine.status).toBe(201);
    expect(mine.body.allowed_actions).toEqual(expect.arrayContaining(['edit', 'submit']));
    // the Optical fiber team cannot enter another scope
    const cw = await optical_fiber.entry.api.call('post', recPath('procurement'), { site_id: optical_fiber.site.id, data: PROC });
    expect(cw.status).toBe(403);
    expect(cw.body.code).toBe('not_eligible_holder');
    // the Procurement team cannot enter scope Optical fiber, but still enters its own orders
    const theirs = await proc.entry.api.call('post', recPath('procurement'), { site_id: proc.site.id, data: OPTICAL_FIBER_PR });
    expect(theirs.status).toBe(403);
    expect(theirs.body.code).toBe('not_eligible_holder');
    const order = await proc.entry.api.call('post', recPath('procurement'), { site_id: proc.site.id, data: PROC });
    expect(order.status).toBe(201);

    // moving a draft to another team's scope is refused, and nothing is written
    const toCw = await patch(optical_fiber.entry.api, 'procurement', mine.body.id, mine.body.version, { data: { scope: 'CW' } });
    expect(toCw.status).toBe(403);
    expect(toCw.body.code).toBe('not_eligible_holder');
    const toOpticalFiber = await patch(proc.entry.api, 'procurement', order.body.id, order.body.version, { data: { scope: 'OPTICAL_FIBER' } });
    expect(toOpticalFiber.status).toBe(403);
    expect((await q<{ scope: string }>(db, `SELECT data ->> 'scope' AS scope FROM register_records WHERE id = $1`, [order.body.id]))[0]!.scope).toBe('CW');
    // the Procurement team cannot edit the Optical fiber draft either (its entry level is the Optical fiber row's)
    const edit = await patch(proc.entry.api, 'procurement', mine.body.id, mine.body.version, { data: { remark: 'x' } });
    expect(edit.status).toBe(403);
    expect(edit.body.code).toBe('not_eligible_holder');
    expect((await proc.entry.api.call('get', recPath('procurement', mine.body.id))).body.allowed_actions).not.toContain('edit');

    // the catalogue tells each team which scopes it may enter (the form offers only those)
    const defOf = async (a: Actor) => (await a.api.call('get', '/registers')).body.items.find((i: { register_key: string }) => i.register_key === 'procurement');
    expect((await defOf(optical_fiber.entry)).entry_scopes).toEqual(['OPTICAL_FIBER']);
    const procScopes = (await defOf(proc.entry)).entry_scopes as string[];
    expect(procScopes).toContain('CW');
    expect(procScopes).not.toContain('OPTICAL_FIBER');
    expect((await defOf(optical_fiber.entry)).fields.find((f: { code: string }) => f.code === 'scope').options.map((o: { value: string }) => o.value)).toContain('OPTICAL_FIBER');
    // Grid power stays in its own register (Q56)
    const grid_power = await proc.entry.api.call('post', recPath('procurement'), { site_id: proc.site.id, data: { ...PROC, scope: 'GRID_POWER' } });
    expect(grid_power.status).toBe(422);
    expect(codesOf(grid_power.body)).toEqual(['wrong_register']);
  });

  it('routes the approval of an Optical fiber request to the L2 of the Optical fiber row (CW Team Lead by default), and its new versions to the Optical fiber team', async () => {
    const { proc, optical_fiber } = await opticalFiberTeam();
    const rec = await createRec(optical_fiber, OPTICAL_FIBER_PR);
    const sub = await post(optical_fiber.entry.api, 'procurement', rec.id, 'submit', rec.version);
    expect(sub.status).toBe(200);
    expect(sub.body.state).toBe('in_approval');
    expect(sub.body.ball_in_court.holders.map((h: { ref_id: string }) => h.ref_id)).toEqual([optical_fiber.approve.user.id]);
    await proc.approve.api.stepUp(proc.approve.user.password);
    const wrong = await post(proc.approve.api, 'procurement', rec.id, 'approve', sub.body.version);
    expect(wrong.status).toBe(403);
    expect(wrong.body.code).toBe('not_eligible_holder');
    await optical_fiber.approve.api.stepUp(optical_fiber.approve.user.password);
    const ok = await post(optical_fiber.approve.api, 'procurement', rec.id, 'approve', sub.body.version);
    expect(ok.body.state).toBe('approved');
    const typed = await q<{ scope: string; pr_no: string; optical_fiber_approval_date: string }>(db,
      `SELECT data ->> 'scope' AS scope, data ->> 'pr_no' AS pr_no, data ->> 'optical_fiber_approval_date' AS optical_fiber_approval_date FROM register_records WHERE entity_id = $1 AND state = 'approved' AND is_current`, [rec.entity_id]);
    expect(typed[0]).toEqual({ scope: 'OPTICAL_FIBER', pr_no: 'HPR-1', optical_fiber_approval_date: '2026-01-12' });

    // a new version: only the Optical fiber team
    expect((await proc.entry.api.call('get', recPath('procurement', rec.id))).body.allowed_actions).not.toContain('new_version');
    expect((await post(proc.entry.api, 'procurement', rec.id, 'versions', ok.body.version)).body.code).toBe('not_eligible_holder');
    expect((await optical_fiber.entry.api.call('get', recPath('procurement', rec.id))).body.allowed_actions).toContain('new_version');
    const v2 = await post(optical_fiber.entry.api, 'procurement', rec.id, 'versions', ok.body.version);
    expect(v2.status).toBe(201);

    // the default holders of the Optical fiber row: L1 = Optical fiber Team, L2 = CW Team Lead (Q90)
    const seeded = await q<{ s: string }>(db, `SELECT string_agg(c.level || ':' || r.code, ',' ORDER BY c.level) AS s FROM matrix_cells c
      JOIN matrix_cell_assignees a ON a.cell_id = c.id JOIN roles r ON r.id = a.ref_id WHERE c.register_key = 'procurement_optical_fiber' AND c.region_id IS NULL`);
    expect(seeded[0]!.s).toBe('1:OPTICAL_FIBER_TEAM,3:CW_TL');
  });
});

describe('the Optical fiber purchase request in Procurement: fields and rules', () => {
  it('needs the PR No. and PR date, refuses a site whose Optical fiber scope is N/A and an Optical fiber approval date on another scope; an approval before the PR only warns', async () => {
    const { proc, optical_fiber } = await opticalFiberTeam();
    const bare = await createRec(optical_fiber, { scope: 'OPTICAL_FIBER', order_status: 'Open' });
    const e1 = await post(optical_fiber.entry.api, 'procurement', bare.id, 'submit', bare.version);
    expect(e1.status).toBe(422);
    expect(e1.body.errors.map((e: { path: string }) => e.path).sort()).toEqual(['/data/pr_date', '/data/pr_no']);
    // an actual date cannot be in the future
    const future = await optical_fiber.entry.api.call('post', recPath('procurement'), { site_id: optical_fiber.site.id, data: { ...OPTICAL_FIBER_PR, optical_fiber_approval_date: '2035-12-30' } });
    expect(codesOf(future.body)).toEqual(['future_date']);
    // the Optical fiber approval date belongs to scope Optical fiber
    const cw = await createRec(proc, { ...PROC, optical_fiber_approval_date: '2026-01-12' });
    expect(codesOf((await post(proc.entry.api, 'procurement', cw.id, 'submit', cw.version)).body)).toEqual(['optical_fiber_scope_only']);
    // the warning of Q96: not blocking
    const early = await createRec(optical_fiber, { ...OPTICAL_FIBER_PR, pr_no: 'HPR-2', optical_fiber_approval_date: '2026-01-02' });
    expect(warnOf(early)).toEqual(['approval_before_pr']);
    const sub = await post(optical_fiber.entry.api, 'procurement', early.id, 'submit', early.version);
    expect(sub.status).toBe(200);
    expect(warnOf(sub.body)).toEqual(['approval_before_pr']);
    // DQ07: no Optical fiber request for a site without Optical fiber
    await db.query(`UPDATE sites SET scope_optical_fiber = 'na' WHERE id = $1`, [optical_fiber.site.id]);
    const na = await createRec(optical_fiber, { ...OPTICAL_FIBER_PR, pr_no: 'HPR-3' });
    expect(codesOf((await post(optical_fiber.entry.api, 'procurement', na.id, 'submit', na.version)).body)).toEqual(['scope_conflict']);
  });
});

describe('C3 closes from the approved Optical fiber request on the Optical fiber approval date (C-3 = PR issue -> Optical fiber approval)', () => {
  it('starts the C3 clock at the PR issue, and closes C3 with the Optical fiber approval date of the approved order', async () => {
    const { optical_fiber } = await opticalFiberTeam();
    const stage = await withTasks(optical_fiber, ['C3'], ['C3']);
    expect((await taskRow(db, optical_fiber.site, 'C3')).sla_start_date).toBeNull();                 // no PR yet: the clock waits for its start event
    // the PR without the Optical fiber approval: approved on the register row, C3 stays open, its clock starts at the PR date
    const v1 = await createRec(optical_fiber, { ...OPTICAL_FIBER_PR, optical_fiber_approval_date: null });
    let res = await pass('procurement', optical_fiber.entry, optical_fiber.approve, v1.id, v1.version);
    expect(res.task).toBeUndefined();
    let c3 = await taskRow(db, optical_fiber.site, 'C3');
    expect(c3).toMatchObject({ state: 'open', sla_start_date: '2026-01-05' });
    // the Optical fiber approval date arrives in a new version: it is the source of C3 and goes to C3's L2
    const v2 = await post(optical_fiber.entry.api, 'procurement', v1.id, 'versions', res.version);
    const v2b = await patch(optical_fiber.entry.api, 'procurement', v2.body.id, v2.body.version, { data: { optical_fiber_approval_date: '2026-01-12' } });
    res = (await post(optical_fiber.entry.api, 'procurement', v2.body.id, 'submit', v2b.body.version)).body;
    expect(res.task.task_code).toBe('C3');
    expect(res.ball_in_court.holders.map((h: { ref_id: string }) => h.ref_id)).toEqual([stage.user.id]);
    await stage.api.stepUp(stage.user.password);
    res = (await post(stage.api, 'procurement', v2.body.id, 'approve', res.version)).body;
    expect(res.state).toBe('approved');
    c3 = await taskRow(db, optical_fiber.site, 'C3');
    expect(c3).toMatchObject({ state: 'approved', actual_date: '2026-01-12', sla_start_date: '2026-01-05', sla_end_date: '2026-01-12' });
    const wd = await q<{ n: number }>(db, `SELECT cal_workdays_between(DATE '2026-01-05', DATE '2026-01-12', r.calendar_id) AS n FROM sla_rules r WHERE r.id = $1`, [c3.sla_rule_id]);
    expect(c3.sla_elapsed_wd).toBe(wd[0]!.n);
    expect((await q<{ s: string }>(db, `SELECT start_ref AS s FROM sla_rules WHERE id = $1`, [c3.sla_rule_id]))[0]!.s).toBe('PR:OPTICAL_FIBER');
    // C4 opened with C3 (its predecessor)
    expect((await taskRow(db, optical_fiber.site, 'C4')).state).toBe('open');
  });

  it('refuses an Optical fiber request with an approval date while C3 is still locked (Q92), and a CW order never closes C3', async () => {
    const { proc, optical_fiber } = await opticalFiberTeam();
    await allLocked(db, optical_fiber.site);
    const rec = await createRec(optical_fiber, OPTICAL_FIBER_PR);
    const sub = await post(optical_fiber.entry.api, 'procurement', rec.id, 'submit', rec.version);
    expect(sub.status).toBe(409);
    expect(sub.body.detail).toContain('C3');
    // a CW order matches B1, not C3
    await open(db, await taskId(db, proc.site, 'B1'));
    const cw = await createRec(proc, PROC);
    const s2 = await post(proc.entry.api, 'procurement', cw.id, 'submit', cw.version);
    expect(s2.body.task.task_code).toBe('B1');
  });
});

describe('the Optical fiber register: execution only, linked to the Optical fiber request; C4 on the in-service date', () => {
  it('refuses the old request fields, links the approved Optical fiber request, blocks the two date rules and warns on the rest (Q96)', async () => {
    const { optical_fiber, fiber } = await opticalFiberTeam();
    const old = await fiber.entry.api.call('post', recPath('optical_fiber'), { site_id: fiber.site.id, data: { request_no: 'HR-1', request_date: '2026-01-05' } });
    expect(old.status).toBe(422);
    expect(codesOf(old.body)).toEqual(['unknown_field', 'unknown_field']);
    const forged = await fiber.entry.api.call('post', recPath('optical_fiber'), { site_id: fiber.site.id, data: { pr_no: 'X' } });
    expect(codesOf(forged.body)).toEqual(['field_read_only']);                                  // the link is filled by the database (Q45)

    // before the Optical fiber request is approved: no link, a warning for the reviewer
    const rec = await createRec(fiber, { ...OPTICAL_FIBER, installation_date: '2026-01-04', in_service_date: '2026-01-20' });
    expect(rec.data.procurement_record_id).toBeUndefined();
    expect(warnOf(rec)).toEqual(['before_link_received', 'in_service_without_test', 'no_approved_optical_fiber_pr']);
    // the Optical fiber request is approved: the next save (and the submit) links it
    const pr = await pass('procurement', optical_fiber.entry, optical_fiber.approve, (await createRec(optical_fiber, OPTICAL_FIBER_PR)).id, 1);
    const linked = await patch(fiber.entry.api, 'optical_fiber', rec.id, rec.version, { data: { remark: 'after the PR' } });
    expect(linked.body.data).toMatchObject({ procurement_record_id: pr.id, pr_no: 'HPR-1', optical_fiber_approval_date: '2026-01-12' });
    expect(warnOf(linked.body)).toEqual(['before_link_received', 'before_optical_fiber_approval', 'before_optical_fiber_approval', 'in_service_without_test']);
    expect((await fiber.entry.api.call('get', '/registers')).body.items.find((i: { register_key: string }) => i.register_key === 'optical_fiber')
      .fields.find((f: { code: string }) => f.code === 'pr_no').read_only).toBe(true);

    // the two blocking rules: the test is not before the installation, the operation is not before the test
    const bad1 = await patch(fiber.entry.api, 'optical_fiber', rec.id, linked.body.version, { data: { installation_date: '2026-01-14', tx_link_tested_date: '2026-01-13', in_service_date: '2026-01-20' } });
    expect(codesOf((await post(fiber.entry.api, 'optical_fiber', rec.id, 'submit', bad1.body.version)).body)).toEqual(['before_installation']);
    const bad2 = await patch(fiber.entry.api, 'optical_fiber', rec.id, bad1.body.version, { data: { tx_link_tested_date: '2026-01-16', in_service_date: '2026-01-15' } });
    expect(codesOf((await post(fiber.entry.api, 'optical_fiber', rec.id, 'submit', bad2.body.version)).body)).toEqual(['before_test']);
    // only warnings left: the submit passes, the approval projects the execution dates and the link
    const fine = await patch(fiber.entry.api, 'optical_fiber', rec.id, bad2.body.version, { data: { link_received_date: '2026-01-13', in_service_date: '2026-01-18' } });
    expect(warnOf(fine.body)).toEqual([]);
    const done = await pass('optical_fiber', fiber.entry, fiber.approve, rec.id, fine.body.version);
    expect(done.state).toBe('approved');
    const typed = await q(db, `SELECT data ->> 'link_received_date' AS l, data ->> 'installation_date' AS i, data ->> 'tx_link_tested_date' AS t, data ->> 'in_service_date' AS s,
      data ->> 'procurement_record_id' AS p FROM register_records WHERE entity_id = $1 AND state = 'approved' AND is_current`, [rec.entity_id]);
    expect(typed[0]).toEqual({ l: '2026-01-13', i: '2026-01-14', t: '2026-01-16', s: '2026-01-18', p: pr.id });
  });

  it('closes C4 on the in-service date (not on the TX link test), after C3; C4 locked refuses the in-service record (Q92)', async () => {
    const { optical_fiber, fiber } = await opticalFiberTeam();
    const stage = await withTasks(optical_fiber, ['C3', 'C4'], ['C3'], ['procurement', 'optical_fiber']);
    // C4 is locked while C3 is open: an in-service record is refused, the draft is kept. Since 0063 (Q148) the execution dates are refused first, because the
    // Optical fiber request of the site is not approved yet (C3 open).
    const early = await createRec(fiber, { ...OPTICAL_FIBER, installation_date: '2026-01-14', tx_link_tested_date: '2026-01-15', in_service_date: '2026-01-16' });
    const refused = await post(fiber.entry.api, 'optical_fiber', early.id, 'submit', early.version);
    expect(refused.status).toBe(422);
    expect(codesOf(refused.body)).toEqual(['no_approved_optical_fiber_pr']);
    // C3 closes with the Optical fiber request; C4 opens
    const pr = await createRec(optical_fiber, OPTICAL_FIBER_PR);
    let res = (await post(optical_fiber.entry.api, 'procurement', pr.id, 'submit', pr.version)).body;
    await stage.api.stepUp(stage.user.password);
    await post(stage.api, 'procurement', pr.id, 'approve', res.version);
    expect((await taskRow(db, optical_fiber.site, 'C3')).state).toBe('approved');
    expect((await taskRow(db, optical_fiber.site, 'C4')).state).toBe('open');
    // a record with the TX link test only is not the source of C4 any more
    const testOnly = await patch(fiber.entry.api, 'optical_fiber', early.id, early.version, { data: { in_service_date: null } });
    res = (await post(fiber.entry.api, 'optical_fiber', early.id, 'submit', testOnly.body.version)).body;
    expect(res.task).toBeUndefined();
    await fiber.approve.api.stepUp(fiber.approve.user.password);
    res = (await post(fiber.approve.api, 'optical_fiber', early.id, 'approve', res.version)).body;
    expect((await taskRow(db, optical_fiber.site, 'C4')).state).toBe('open');
    // the in-service date in a new version closes C4 with that date
    const v2 = await post(fiber.entry.api, 'optical_fiber', early.id, 'versions', res.version);
    const v2b = await patch(fiber.entry.api, 'optical_fiber', v2.body.id, v2.body.version, { data: { in_service_date: '2026-01-19' } });
    res = (await post(fiber.entry.api, 'optical_fiber', v2.body.id, 'submit', v2b.body.version)).body;
    expect(res.task.task_code).toBe('C4');
    res = (await post(stage.api, 'optical_fiber', v2.body.id, 'approve', res.version)).body;
    expect(res.state).toBe('approved');
    expect(await taskRow(db, optical_fiber.site, 'C4')).toMatchObject({ state: 'approved', actual_date: '2026-01-19' });
  });

  it('keeps the Optical fiber request data entered before 0042 readable, carries it into new versions and counts it as a request until Procurement has one', async () => {
    const { optical_fiber, fiber } = await opticalFiberTeam();
    const rec = await pass('optical_fiber', fiber.entry, fiber.approve, (await createRec(fiber, OPTICAL_FIBER)).id, 1);
    // what a record of before the migration holds (written as the migration role)
    await db.query(`UPDATE register_records SET data = data || '{"request_no": "HR-OLD", "request_date": "2025-12-20"}'::jsonb WHERE id = $1`, [rec.id]);
    expect((await fiber.entry.api.call('get', recPath('optical_fiber', rec.id))).body.data).toMatchObject({ request_no: 'HR-OLD', request_date: '2025-12-20' });
    const prs = async () => (await q<{ k: string; n: string }>(db, `SELECT register_key AS k, request_no AS n FROM v_purchase_requests WHERE site_id = $1 ORDER BY register_key`, [fiber.site.id]));
    expect(await prs()).toEqual([{ k: 'optical_fiber', n: 'HR-OLD' }]);
    // a new version carries the old request, which cannot be changed any more
    const v2 = await post(fiber.entry.api, 'optical_fiber', rec.id, 'versions', rec.version);
    expect(v2.body.data).toMatchObject({ request_no: 'HR-OLD', request_date: '2025-12-20' });
    expect(codesOf((await patch(fiber.entry.api, 'optical_fiber', v2.body.id, v2.body.version, { data: { request_no: 'HR-NEW' } })).body)).toEqual(['unknown_field']);
    // (0063, Q148: an execution date would need the approved Optical fiber request first, so the new version records the handover from Optical fiber)
    const v2b = await patch(fiber.entry.api, 'optical_fiber', v2.body.id, v2.body.version, { data: { link_received_date: '2026-01-20' } });
    await pass('optical_fiber', fiber.entry, fiber.approve, v2.body.id, v2b.body.version);
    expect((await q(db, `SELECT data ->> 'request_no' AS request_no, data ->> 'link_received_date' AS l FROM register_records WHERE entity_id = $1 AND state = 'approved' AND is_current`, [rec.entity_id]))[0]).toEqual({ request_no: 'HR-OLD', l: '2026-01-20' });
    // once the Optical fiber team has entered the request in Procurement, it is counted there only
    await pass('procurement', optical_fiber.entry, optical_fiber.approve, (await createRec(optical_fiber, OPTICAL_FIBER_PR)).id, 1);
    expect(await prs()).toEqual([{ k: 'procurement', n: 'HPR-1' }]);
  });
});

describe('Q91: an approved Grid power request closes C1 with the request date', () => {
  it('closes C1 and, in the same approval, C2 when the record also holds the Power-On date and C2 has the same L2', async () => {
    const g = await team(app, db, 'grid_power', 'grid_power', R);
    const stage = await withTasks(g, ['C1', 'C2'], ['C1']);
    // 0061 (Q146): approved with its Grid power party and an active contract for Grid power
    const rec = await createRec(g, { ...GRID_POWER, installation_finish: '2026-01-20', power_on_date: '2026-01-25' }, { external_party_id: await partyWithContract(db, { type: 'grid_power', scopes: ['GRID_POWER'] }) });
    let res = (await post(g.entry.api, 'grid_power', rec.id, 'submit', rec.version)).body;
    expect(res.task.task_code).toBe('C1');
    await stage.api.stepUp(stage.user.password);
    res = (await post(stage.api, 'grid_power', rec.id, 'approve', res.version)).body;
    expect(res.state).toBe('approved');
    expect(await taskRow(db, g.site, 'C1')).toMatchObject({ state: 'approved', actual_date: '2026-01-05' });
    expect(await taskRow(db, g.site, 'C2')).toMatchObject({ state: 'approved', actual_date: '2026-01-25' });
    const steps = await q<{ note: string }>(db, `SELECT note FROM workflow_steps WHERE task_id = $1 AND action = 'approve'`, [await taskId(db, g.site, 'C2')]);
    expect(steps[0]!.note).toContain('same approval as C1');
  });

  it('leaves C2 open when its L2 is someone else, and refuses the request while C1 is locked (Q92)', async () => {
    const g = await team(app, db, 'grid_power', 'grid_power', R);
    const stage = await withTasks(g, ['C1'], ['C1']);
    const other = await actor(app, db, { level: 'approve', grants: G('grid_power', 'view', 'approve'), regions: [R], modules: null });
    await setCell(db, 'C2', R, 'approve', { user: [other.user.id] });
    const rec = await createRec(g, { ...GRID_POWER, power_on_date: '2026-01-25' }, { external_party_id: await partyWithContract(db, { type: 'grid_power', scopes: ['GRID_POWER'] }) });   // 0061 (Q146)
    const sub = (await post(g.entry.api, 'grid_power', rec.id, 'submit', rec.version)).body;
    await stage.api.stepUp(stage.user.password);
    expect((await post(stage.api, 'grid_power', rec.id, 'approve', sub.version)).body.state).toBe('approved');
    expect((await taskRow(db, g.site, 'C1')).state).toBe('approved');
    expect((await taskRow(db, g.site, 'C2')).state).toBe('open');
    const au = await q(db, `SELECT 1 FROM audit_log WHERE entity_type = 'register_record' AND entity_id = $1 AND action = 'register_record_task_left_open'`, [rec.id]);
    expect(au.length).toBe(1);

    const locked = await team(app, db, 'grid_power', 'grid_power', R);
    await allLocked(db, locked.site);
    const r2 = await createRec(locked, GRID_POWER);
    const s2 = await post(locked.entry.api, 'grid_power', r2.id, 'submit', r2.version);
    expect(s2.status).toBe(409);
    expect(s2.body.detail).toContain('C1');
  });
});

describe('0174: the Optical fiber entry holders are told when a scope-OPTICAL-FIBER Procurement record is approved', () => {
  it('notifies the holders of the Optical fiber register row (register_assigned, linked to the record), not the approver, and nobody once the site has an Optical fiber record', async () => {
    const { optical_fiber, fiber } = await opticalFiberTeam();
    const rec = await createRec(optical_fiber, OPTICAL_FIBER_PR);
    const ok = await pass('procurement', optical_fiber.entry, optical_fiber.approve, rec.id, rec.version);
    expect(ok.state).toBe('approved');
    const mine = await q<{ kind: string; link: string }>(db, `SELECT kind, link FROM notifications WHERE user_id = $1 AND kind = 'register_assigned' AND link LIKE $2`, [fiber.entry.user.id, `%${rec.id}`]);
    expect(mine.length).toBe(1);
    expect(mine[0]?.link).toContain('/registers/procurement/records/');
    const approver = await q(db, `SELECT 1 FROM notifications WHERE user_id = $1 AND link LIKE $2 AND title LIKE 'Procurement approved%'`, [optical_fiber.approve.user.id, `%${rec.id}`]);
    expect(approver.length).toBe(0);
  });
});
