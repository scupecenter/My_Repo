import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { allLocked, approve, open, q, taskId, taskRow } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G, GECOL, HLC, HLC_PR, PROC, Team, approveAll, createRec, post, regCell, team } from './reg-helpers';
import { Actor, Site, actor, setCell } from './wf-helpers';
import { partyWithContract } from './p4b-helpers';

/**
 * Migration 4273 (G10): the readiness notice beyond HLC, and readiness filled at write time.
 *   - a Procurement approval notifies the GECOL entry holders when a GECOL row of the site links to it (1080) and the site is not yet powered;
 *   - a GECOL approval with a power-on date, or an HLC approval with an in-service date, notifies the readiness_handover entry holders once
 *     the other utility is ready too (power on and fiber in service), unless the site already has a handover record;
 *   - site_readiness stores the dashboard GECOL/HLC readiness per site and is refreshed on every write (register rows, B13, pr_date).
 * Region 7 and the advisory lock of hlc-procurement.test.ts: the same register cells in the one shared database.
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

/** One entry, one review and one approve holder of the register row in a region, on the given site (shared with the other teams). */
async function sameSiteTeam(key: string, module: string, site: Site, region: number): Promise<Team> {
  const entry = await actor(app, db, { level: 'entry', grants: G(module, 'view', 'create', 'edit'), regions: [region], modules: null });
  const review = await actor(app, db, { level: 'review', grants: G(module, 'view'), regions: [region], modules: null });
  const approve = await actor(app, db, { level: 'approve', grants: G(module, 'view', 'approve'), regions: [region], modules: null });
  await regCell(db, key, region, 'entry', { user: [entry.user.id] });
  await regCell(db, key, region, 'review', { user: [review.user.id] });
  await regCell(db, key, region, 'approve', { user: [approve.user.id] });
  return { key, site, region, entry, review, approve };
}

/** Procurement, HLC scope, HLC register, GECOL and readiness_handover teams, all on one site with GECOL and HLC scope on. */
async function setup(): Promise<{ proc: Team; hlc: Team; fiber: Team; gecol: Team; handover: Team }> {
  const proc = await team(app, db, 'procurement', 'procurement', R);
  const entry = await actor(app, db, { level: 'entry', grants: G('procurement', 'view', 'create', 'edit'), regions: [R], modules: null });
  const approve = await actor(app, db, { level: 'approve', grants: G('procurement', 'view', 'approve'), regions: [R], modules: null });
  await regCell(db, 'procurement_hlc', R, 'entry', { user: [entry.user.id] });
  await regCell(db, 'procurement_hlc', R, 'approve', { user: [approve.user.id] });
  const hlc: Team = { ...proc, entry, review: approve, approve };
  const fiber = await sameSiteTeam('hlc', 'hlc', proc.site, R);
  const gecol = await sameSiteTeam('gecol', 'gecol', proc.site, R);
  const handover = await sameSiteTeam('readiness_handover', 'readiness_handover', proc.site, R);
  return { proc, hlc, fiber, gecol, handover };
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

/** Approves a task-sourced record through the stage approver of its task; returns the final body. */
async function passStage(stage: Actor, key: string, id: string, version: number): Promise<Record<string, any>> {
  let res = await post(stage.api, key, id, 'approve', version);
  if (res.status !== 200) throw new Error(`approve failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as Record<string, any>;
}

const readinessOf = async (siteId: string): Promise<Record<string, unknown>> =>
  (await q<Record<string, unknown>>(db, `SELECT in_scope_gecol, gecol_powered, gecol_waiting_since::text AS gecol_waiting_since,
    gecol_no_record, gecol_civil_ready_no_power, in_scope_hlc, hlc_in_service, hlc_waiting_since::text AS hlc_waiting_since,
    hlc_no_record, hlc_installed_not_in_service, handover_ready, handover_uplink_ready_date::text AS handover_uplink_ready_date,
    handover_power_safe FROM site_readiness WHERE site_id = $1`, [siteId]))[0]!;

const notices = async (userId: string, recordId: string): Promise<{ kind: string; link: string; title: string }[]> =>
  q<{ kind: string; link: string; title: string }>(db, `SELECT kind, link, title FROM notifications WHERE user_id = $1 AND kind = 'register_assigned' AND link LIKE $2`, [userId, `%${recordId}`]);

describe('4273: the GECOL entry holders are told when a linked Procurement record is approved', () => {
  it('notifies the holders of the GECOL row (register_assigned, linked to the record), not the approver', async () => {
    const { proc, gecol } = await setup();
    const prec = await createRec(proc, PROC);
    const grec = await createRec(gecol, { ...GECOL, procurement_record_id: prec.id });
    expect(grec.data.procurement_record_id).toBe(prec.id);
    const ok = await approveAll(proc, prec.id, prec.version);
    expect(ok.state).toBe('approved');
    const mine = await notices(gecol.entry.user.id, prec.id);
    expect(mine.length).toBe(1);
    expect(mine[0]?.link).toContain('/registers/procurement/records/');
    expect(mine[0]?.title).toContain('GECOL');
    const approver = await notices(proc.approve.user.id, prec.id);
    expect(approver.filter((n) => n.title.startsWith('Procurement approved'))).toEqual([]);
  });

  it('stays silent once the site is already powered (the typed row says so)', async () => {
    const { proc, gecol } = await setup();
    const prec = await createRec(proc, PROC);
    const grec = await createRec(gecol, { ...GECOL, procurement_record_id: prec.id });
    // the approved powered projection, written straight into the typed table as the register projection would
    await db.query(`INSERT INTO gecol_records (id, site_id, region_id, request_date, power_on_date, register_record_id, record_version)
      VALUES ($1, $2, $3, DATE '2026-01-05', DATE '2026-01-25', $4, $5)`,
    [grec.entity_id, gecol.site.id, R, grec.id, grec.version]);
    expect((await readinessOf(gecol.site.id)).gecol_powered).toBe(true);
    const ok = await approveAll(proc, prec.id, prec.version);
    expect(ok.state).toBe('approved');
    expect(await notices(gecol.entry.user.id, prec.id)).toEqual([]);
  });
});

describe('4273: the handover holders are told once power is on and fiber is in service', () => {
  it('stays silent after the first utility, notifies on the second, and never tells the approver', async () => {
    const { hlc, fiber, gecol, handover } = await setup();
    const stage = await withTasks(hlc, ['C1', 'C2', 'C3', 'C4'], ['C1', 'C3'], ['procurement', 'hlc', 'gecol']);
    // C3 closes with the HLC request; C4 opens
    const pr = await createRec(hlc, HLC_PR);
    let res = (await post(hlc.entry.api, 'procurement', pr.id, 'submit', pr.version)).body;
    await stage.api.stepUp(stage.user.password);
    res = await passStage(stage, 'procurement', pr.id, res.version);
    expect(res.state).toBe('approved');
    expect((await taskRow(db, hlc.site, 'C3')).state).toBe('approved');
    expect((await taskRow(db, hlc.site, 'C4')).state).toBe('open');
    // the first utility (power on): no handover notice yet
    const grec = await createRec(gecol, { ...GECOL, installation_finish: '2026-01-20', power_on_date: '2026-01-25' }, { external_party_id: await partyWithContract(db, { type: 'gecol', scopes: ['GECOL'] }) });
    res = (await post(gecol.entry.api, 'gecol', grec.id, 'submit', grec.version)).body;
    expect(res.task.task_code).toBe('C1');
    res = await passStage(stage, 'gecol', grec.id, res.version);
    expect(res.state).toBe('approved');
    expect(await notices(handover.entry.user.id, grec.id)).toEqual([]);
    // the second utility (in service): the handover holders are told, linked to the HLC record
    const hrec = await createRec(fiber, { ...HLC, installation_date: '2026-01-14', tx_link_tested_date: '2026-01-16', in_service_date: '2026-01-18', link_received_date: '2026-01-13' });
    res = (await post(fiber.entry.api, 'hlc', hrec.id, 'submit', hrec.version)).body;
    expect(res.task.task_code).toBe('C4');
    res = await passStage(stage, 'hlc', hrec.id, res.version);
    expect(res.state).toBe('approved');
    const mine = await notices(handover.entry.user.id, hrec.id);
    expect(mine.length).toBe(1);
    expect(mine[0]?.link).toContain('/registers/hlc/records/');
    expect(mine[0]?.title).toContain('ready for handover');
    const approver = await notices(stage.user.id, hrec.id);
    expect(approver.filter((n) => n.title.includes('handover'))).toEqual([]);
    expect(await readinessOf(hlc.site.id)).toMatchObject({
      in_scope_gecol: true, gecol_powered: true, gecol_no_record: false, gecol_civil_ready_no_power: false,
      in_scope_hlc: true, hlc_in_service: true, hlc_no_record: false, hlc_installed_not_in_service: false,
      handover_ready: false,
    });
  });
});

describe('4273: site_readiness is filled at write time', () => {
  it('stores the GECOL wait, the HLC installed-not-in-service wait from the PR date, and civil-ready-no-power once B13 is approved', async () => {
    const { hlc, fiber, gecol } = await setup();
    const stage = await withTasks(hlc, ['C1', 'C3', 'C4'], ['C1', 'C3'], ['procurement', 'hlc', 'gecol']);
    // the HLC request first (C3), so the execution dates are accepted
    const pr = await createRec(hlc, HLC_PR);
    let res = (await post(hlc.entry.api, 'procurement', pr.id, 'submit', pr.version)).body;
    await stage.api.stepUp(stage.user.password);
    res = await passStage(stage, 'procurement', pr.id, res.version);
    expect(res.state).toBe('approved');
    // HLC installed but not in service: no C4 source, so the matrix approver approves it
    const hrec = await createRec(fiber, { ...HLC, installation_date: '2026-01-14', tx_link_tested_date: '2026-01-16' });
    res = (await post(fiber.entry.api, 'hlc', hrec.id, 'submit', hrec.version)).body;
    expect(res.task).toBeUndefined();
    await fiber.approve.api.stepUp(fiber.approve.user.password);
    res = (await post(fiber.approve.api, 'hlc', hrec.id, 'approve', res.version)).body;
    expect(res.state).toBe('approved');
    // GECOL requested but not powered: C1 closes on the request date
    const grec = await createRec(gecol, { ...GECOL }, { external_party_id: await partyWithContract(db, { type: 'gecol', scopes: ['GECOL'] }) });
    res = (await post(gecol.entry.api, 'gecol', grec.id, 'submit', grec.version)).body;
    expect(res.task.task_code).toBe('C1');
    res = await passStage(stage, 'gecol', grec.id, res.version);
    expect(res.state).toBe('approved');
    expect(await readinessOf(hlc.site.id)).toMatchObject({
      in_scope_gecol: true, gecol_powered: false, gecol_waiting_since: '2026-01-05', gecol_no_record: false,
      gecol_civil_ready_no_power: false,
      in_scope_hlc: true, hlc_in_service: false, hlc_waiting_since: '2026-01-05', hlc_no_record: false,
      hlc_installed_not_in_service: true,
      handover_ready: false, handover_uplink_ready_date: null, handover_power_safe: null,
    });
    // B13 (CW PAC) approved: the same site is now civilly ready but not electrified
    await approve(db, hlc.site, 'B13', '2026-01-10');
    expect(await readinessOf(hlc.site.id)).toMatchObject({ gecol_civil_ready_no_power: true });
  });
});
