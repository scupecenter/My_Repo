import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { allLocked, open, q, taskId } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G, GECOL, HLC_PR, PROC, Team, createRec, otherSite, patch, post, recPath, regCell, team } from './reg-helpers';
import { Actor, actor, setCell } from './wf-helpers';
import { partyWithContract } from './p4b-helpers';

/**
 * Migrations 4176/4178/4179 (AH-71 G-B11/G-B13/G-B14): grid power gets the auto-derived procurement link and the
 * multi-purchase-request machinery optical fiber has, and a valid explicit pick of the link sticks on both registers.
 * Region 7 and the register-cell lock of the other register suites (770101).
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
/** An HLC execution record with no date (a survey / status only), so no ordering warning of 0042 shows. */
const HLC = { fiber_status: 'Exchange' };
const codesOf = (body: { errors?: { code: string }[] }): string[] => (body.errors ?? []).map((e) => e.code).sort();
const audits = (action: string, id: string) => q(db, `SELECT reason, after FROM audit_log WHERE action = $1 AND entity_id = $2`, [action, id]);

interface GecolTeam { proc: Team; gecol: Team }
interface HlcTeam { proc: Team; hlc: Team; fiber: Team }

async function gecolTeam(): Promise<GecolTeam> {
  const proc = await team(app, db, 'procurement', 'procurement', R);
  const row = await team(app, db, 'gecol', 'gecol', R);
  return { proc, gecol: { ...row, site: proc.site } };
}

async function hlcTeam(): Promise<HlcTeam> {
  const proc = await team(app, db, 'procurement', 'procurement', R);
  const entry = await actor(app, db, { level: 'entry', grants: G('procurement', 'view', 'create', 'edit'), regions: [R], modules: null });
  const approve = await actor(app, db, { level: 'approve', grants: G('procurement', 'view', 'approve'), regions: [R], modules: null });
  await regCell(db, 'procurement_hlc', R, 'entry', { user: [entry.user.id] });
  await regCell(db, 'procurement_hlc', R, 'approve', { user: [approve.user.id] });
  const fiberEntry = await actor(app, db, { level: 'entry', grants: G('hlc', 'view', 'create', 'edit'), regions: [R], modules: null });
  const fiberApprove = await actor(app, db, { level: 'approve', grants: G('hlc', 'view', 'approve'), regions: [R], modules: null });
  await regCell(db, 'hlc', R, 'entry', { user: [fiberEntry.user.id] });
  await regCell(db, 'hlc', R, 'approve', { user: [fiberApprove.user.id] });
  return {
    proc,
    hlc: { ...proc, entry, review: approve, approve },
    fiber: { key: 'hlc', site: proc.site, region: R, entry: fiberEntry, review: fiberApprove, approve: fiberApprove },
  };
}

async function submit(key: string, l1: Actor, id: string, version: number): Promise<Record<string, any>> {
  const res = await post(l1.api, key, id, 'submit', version);
  if (res.status !== 200) throw new Error(`submit failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as Record<string, any>;
}
async function approveBy(key: string, l2: Actor, id: string, version: number): Promise<Record<string, any>> {
  await l2.api.stepUp(l2.user.password);
  const res = await post(l2.api, key, id, 'approve', version);
  if (res.status !== 200) throw new Error(`approve failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as Record<string, any>;
}
async function pass(key: string, l1: Actor, l2: Actor, id: string, version: number): Promise<Record<string, any>> {
  const s = await submit(key, l1, id, version);
  return s.state === 'approved' ? s : approveBy(key, l2, id, s.version);
}

/** All tasks locked, MS1 approved, C1 open, and one stage approver on C1 (the GECOL record's task). */
async function withTasks(t: Team, codes: string[], opened: string[], modules: string[] = [t.key]): Promise<Actor> {
  await allLocked(db, t.site);
  await db.query(`UPDATE task_instances SET state = 'approved', actual_date = DATE '2025-12-01' WHERE id = $1`, [await taskId(db, t.site, 'MS1')]);
  for (const c of opened) await open(db, await taskId(db, t.site, c));
  const stageApprove = await actor(app, db, { level: 'approve', grants: modules.flatMap((m) => G(m, 'view', 'approve')), regions: [t.region], modules: null });
  for (const c of codes) await setCell(db, c, t.region, 'approve', { user: [stageApprove.user.id] });
  return stageApprove;
}

describe('4176: the GECOL record derives its procurement link from the latest approved order of the site', () => {
  it('keeps the typed Q56 PR number while no order is approved, then rewrites the link from the latest approved order', async () => {
    const { proc, gecol } = await gecolTeam();
    const rec = await createRec(gecol, GECOL);
    expect(rec.data.pr_no).toBe('GP-1');                                    // the typed Q56 PR is not erased while there is no order
    expect(rec.data.procurement_record_id).toBeUndefined();
    const prA = await createRec(proc, { ...PROC, pr_no: 'PR-A', pr_date: '2026-01-05' });
    await pass('procurement', proc.entry, proc.approve, prA.id, prA.version);
    const one = await patch(gecol.entry.api, 'gecol', rec.id, rec.version, { data: { remark: 'after A' } });
    expect(one.body.data).toMatchObject({ pr_no: 'PR-A', procurement_record_id: prA.id });
    const prB = await createRec(proc, { ...PROC, pr_no: 'PR-B', pr_date: '2026-01-06' });
    await pass('procurement', proc.entry, proc.approve, prB.id, prB.version);
    const two = await patch(gecol.entry.api, 'gecol', rec.id, one.body.version, { data: { remark: 'after B' } });
    expect(two.body.data).toMatchObject({ pr_no: 'PR-B', procurement_record_id: prB.id });   // the latest approved order wins
  });

  it('derives the link at creation when the order is already approved', async () => {
    const { proc, gecol } = await gecolTeam();
    const pr = await createRec(proc, { ...PROC, pr_no: 'PR-1' });
    await pass('procurement', proc.entry, proc.approve, pr.id, pr.version);
    const rec = await createRec(gecol, GECOL);
    expect(rec.data).toMatchObject({ pr_no: 'PR-1', procurement_record_id: pr.id });
  });
});

describe('4178: the GECOL record names its purchase requests', () => {
  it('names two requests: the view shows them required, the link follows only once both are approved', async () => {
    const { proc, gecol } = await gecolTeam();
    const prA = await createRec(proc, { ...PROC, pr_no: 'PR-A', pr_date: '2026-01-05' });
    const prB = await createRec(proc, { ...PROC, pr_no: 'PR-B', pr_date: '2026-01-06' });
    const rec = await createRec(gecol, GECOL);
    const path = recPath('gecol', rec.id, '/purchase-requests');
    const ok = await gecol.entry.api.call('put', path, { procurement_entity_ids: [prA.entity_id, prB.entity_id] }, { 'If-Match': `"${rec.version}"` });
    expect(ok.status).toBe(200);
    expect(ok.body.purchase_requests).toMatchObject({ linked_explicitly: true, complete: false, required: 2, approved: 0 });
    expect(ok.body.data.pr_no).toBe('GP-1');                               // nothing approved yet: the typed value stays
    await pass('procurement', proc.entry, proc.approve, prA.id, prA.version);
    const one = await patch(gecol.entry.api, 'gecol', rec.id, ok.body.version, { data: { remark: 'after A' } });
    expect(one.body.data).toMatchObject({ pr_no: 'PR-A' });
    expect(one.body.data.procurement_record_id).toBeUndefined();           // incomplete: no single link yet
    await pass('procurement', proc.entry, proc.approve, prB.id, prB.version);
    const two = await patch(gecol.entry.api, 'gecol', rec.id, one.body.version, { data: { remark: 'after B' } });
    expect(two.body.data).toMatchObject({ pr_no: 'PR-A, PR-B', procurement_record_id: prB.id });
    expect(two.body.purchase_requests).toMatchObject({ linked_explicitly: true, complete: true, required: 2, approved: 2 });
  });

  it('refuses a request that is not a Procurement record of the site (not_gecol_pr), a stale version (412), and a non-holder (403); a new version copies the named requests', async () => {
    const { proc, gecol } = await gecolTeam();
    const pr = await createRec(proc, { ...PROC, pr_no: 'PR-1' });
    const away = await createRec(await otherSite(db, proc), PROC);        // another site
    const rec = await createRec(gecol, GECOL, { external_party_id: await partyWithContract(db, { type: 'gecol', scopes: ['GECOL'] }) });
    const path = recPath('gecol', rec.id, '/purchase-requests');
    const bad = await gecol.entry.api.call('put', path, { procurement_entity_ids: [away.entity_id] }, { 'If-Match': `"${rec.version}"` });
    expect(bad.status).toBe(422);
    expect(codesOf(bad.body)).toEqual(['not_gecol_pr']);
    const notProc = await gecol.entry.api.call('put', path, { procurement_entity_ids: [rec.entity_id] }, { 'If-Match': `"${rec.version}"` });
    expect(notProc.status).toBe(422);
    expect(codesOf(notProc.body)).toEqual(['not_gecol_pr']);
    expect((await gecol.entry.api.call('put', path, { procurement_entity_ids: [pr.entity_id] }, { 'If-Match': '"999"' })).status).toBe(412);
    expect((await gecol.approve.api.call('put', path, { procurement_entity_ids: [pr.entity_id] }, { 'If-Match': `"${rec.version}"` })).status).toBe(403);
    const ok = await gecol.entry.api.call('put', path, { procurement_entity_ids: [pr.entity_id] }, { 'If-Match': `"${rec.version}"` });
    expect(ok.status).toBe(200);
    expect((await audits('gecol_pr_links_set', rec.id)).length).toBe(1);
    // a new version is made from the approved version in force: C1 open, the stage approver approves, then version it
    const stage = await withTasks(gecol, ['C1'], ['C1']);
    const approved = await pass('gecol', gecol.entry, stage, rec.id, ok.body.version);
    const v2 = await post(gecol.entry.api, 'gecol', rec.id, 'versions', approved.version);
    expect(v2.body.purchase_requests.linked_explicitly).toBe(true);
    expect((await q(db, 'SELECT procurement_entity_id FROM gecol_pr_links WHERE gecol_record_id = $1', [v2.body.id])).length).toBe(1);
  });

  it('refuses the submit while a named request is unapproved once execution started (no_approved_gecol_pr), and passes once all are approved', async () => {
    const { proc, gecol } = await gecolTeam();
    const pr = await createRec(proc, { ...PROC, pr_no: 'PR-1' });
    const rec = await createRec(gecol, { ...GECOL, installation_finish: '2026-01-20' });
    const path = recPath('gecol', rec.id, '/purchase-requests');
    const ok = await gecol.entry.api.call('put', path, { procurement_entity_ids: [pr.entity_id] }, { 'If-Match': `"${rec.version}"` });
    expect(ok.status).toBe(200);
    await withTasks(gecol, ['C1'], ['C1', 'B1']);   // B1 open too: the named Procurement request is submitted below
    await setCell(db, 'B1', R, 'approve', { user: [proc.approve.user.id] });   // an open B1 makes its task cell the approve holder
    const refused = await post(gecol.entry.api, 'gecol', rec.id, 'submit', ok.body.version);
    expect(refused.status).toBe(422);
    expect(codesOf(refused.body)).toEqual(['no_approved_gecol_pr']);
    expect(refused.body.errors[0].path).toBe('/data/installation_finish');
    await pass('procurement', proc.entry, proc.approve, pr.id, pr.version);
    const sub = await post(gecol.entry.api, 'gecol', rec.id, 'submit', ok.body.version);
    expect(sub.status).toBe(200);
    expect(sub.body.state).toBe('in_approval');
  });

  it('refuses the final approval when a named request is cancelled after the submit', async () => {
    const { proc, gecol } = await gecolTeam();
    const pr = await createRec(proc, { ...PROC, pr_no: 'PR-1' });
    const apr = await pass('procurement', proc.entry, proc.approve, pr.id, pr.version);
    const rec = await createRec(gecol, { ...GECOL, installation_finish: '2026-01-20' }, { external_party_id: await partyWithContract(db, { type: 'gecol', scopes: ['GECOL'] }) });
    const path = recPath('gecol', rec.id, '/purchase-requests');
    const ok = await gecol.entry.api.call('put', path, { procurement_entity_ids: [pr.entity_id] }, { 'If-Match': `"${rec.version}"` });
    expect(ok.status).toBe(200);
    const stage = await withTasks(gecol, ['C1'], ['C1', 'B1']);   // B1 open too: the named request gets a cancelling version below
    await setCell(db, 'B1', R, 'approve', { user: [proc.approve.user.id] });   // an open B1 makes its task cell the approve holder
    const sub = await submit('gecol', gecol.entry, rec.id, ok.body.version);
    expect(sub.state).toBe('in_approval');
    // the named request is cancelled in a new version: it leaves the set
    const v2 = await post(proc.entry.api, 'procurement', pr.id, 'versions', apr.version);
    const v2b = await patch(proc.entry.api, 'procurement', v2.body.id, v2.body.version, { data: { order_status: 'Cancelled' } });
    await pass('procurement', proc.entry, proc.approve, v2.body.id, v2b.body.version);
    await stage.api.stepUp(stage.user.password);
    const refused = await post(stage.api, 'gecol', rec.id, 'approve', sub.version);
    expect(refused.status).toBe(422);
    expect(codesOf(refused.body)).toEqual(['no_approved_gecol_pr']);
  });

  it('notifies the entry holders of the GECOL row that names the approved order, and nobody for an order it does not name', async () => {
    const { proc, gecol } = await gecolTeam();
    const named = await createRec(proc, { ...PROC, pr_no: 'PR-NAMED' });
    const unnamed = await createRec(proc, { ...PROC, pr_no: 'PR-OTHER', pr_date: '2026-01-06' });
    const rec = await createRec(gecol, GECOL);
    const path = recPath('gecol', rec.id, '/purchase-requests');
    const ok = await gecol.entry.api.call('put', path, { procurement_entity_ids: [named.entity_id] }, { 'If-Match': `"${rec.version}"` });
    expect(ok.status).toBe(200);
    const approved = await pass('procurement', proc.entry, proc.approve, named.id, named.version);
    expect(approved.state).toBe('approved');
    const mine = await q<{ kind: string; link: string; title: string }>(db, `SELECT kind, link, title FROM notifications WHERE user_id = $1 AND kind = 'register_assigned' AND link LIKE $2`, [gecol.entry.user.id, `%${named.id}`]);
    expect(mine.length).toBe(1);
    expect(mine[0]?.title).toContain('Procurement approved');
    expect(mine[0]?.link).toContain('/registers/procurement/records/');
    await pass('procurement', proc.entry, proc.approve, unnamed.id, unnamed.version);
    const after = await q(db, `SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'register_assigned'`, [gecol.entry.user.id]);
    expect(after.length).toBe(1);
  });
});

describe('4179: a valid explicit pick of the procurement link sticks', () => {
  it('adopts a valid HLC pick into the named set, and ignores a pick of the wrong scope', async () => {
    const { proc, hlc, fiber } = await hlcTeam();
    const prA = await createRec(hlc, { ...HLC_PR, pr_no: 'HPR-A', pr_date: '2026-01-05', hlc_approval_date: '2026-01-12' });
    const prB = await createRec(hlc, { ...HLC_PR, pr_no: 'HPR-B', pr_date: '2026-01-06', hlc_approval_date: '2026-01-13' });
    await pass('procurement', hlc.entry, hlc.approve, prA.id, prA.version);
    await pass('procurement', hlc.entry, hlc.approve, prB.id, prB.version);
    const rec = await createRec(fiber, HLC);
    expect(rec.data).toMatchObject({ pr_no: 'HPR-A, HPR-B', procurement_record_id: prB.id, hlc_approval_date: '2026-01-13' });
    await db.query(`UPDATE register_records SET data = data || $1::jsonb WHERE id = $2`, [JSON.stringify({ procurement_record_id: prA.id }), rec.id]);
    const picked = await fiber.entry.api.call('get', recPath('hlc', rec.id));
    expect(picked.body.data).toMatchObject({ pr_no: 'HPR-A', procurement_record_id: prA.id, hlc_approval_date: '2026-01-12' });
    expect(picked.body.purchase_requests).toMatchObject({ linked_explicitly: true, required: 1, complete: true });
    expect((await q<{ e: string }>(db, `SELECT procurement_entity_id AS e FROM hlc_pr_links WHERE hlc_record_id = $1`, [rec.id])).map((r) => r.e)).toEqual([prA.entity_id]);
    // a pick of a request of the wrong scope is ignored: the set derives as before
    const cw = await createRec(proc, PROC);
    await db.query(`UPDATE register_records SET data = data || $1::jsonb WHERE id = $2`, [JSON.stringify({ procurement_record_id: cw.id }), rec.id]);
    const kept = await fiber.entry.api.call('get', recPath('hlc', rec.id));
    expect(kept.body.data).toMatchObject({ pr_no: 'HPR-A', procurement_record_id: prA.id });
    expect((await q(db, `SELECT procurement_entity_id FROM hlc_pr_links WHERE hlc_record_id = $1`, [rec.id])).length).toBe(1);
  });

  it('adopts a valid GECOL pick into the named set, and ignores a pick of another site', async () => {
    const { proc, gecol } = await gecolTeam();
    const prA = await createRec(proc, { ...PROC, pr_no: 'PR-A', pr_date: '2026-01-05' });
    const prB = await createRec(proc, { ...PROC, pr_no: 'PR-B', pr_date: '2026-01-06' });
    await pass('procurement', proc.entry, proc.approve, prA.id, prA.version);
    await pass('procurement', proc.entry, proc.approve, prB.id, prB.version);
    const rec = await createRec(gecol, GECOL);
    expect(rec.data).toMatchObject({ pr_no: 'PR-B', procurement_record_id: prB.id });   // the latest approved order wins at creation
    await db.query(`UPDATE register_records SET data = data || $1::jsonb WHERE id = $2`, [JSON.stringify({ procurement_record_id: prA.id }), rec.id]);
    const picked = await gecol.entry.api.call('get', recPath('gecol', rec.id));
    expect(picked.body.data).toMatchObject({ pr_no: 'PR-A', procurement_record_id: prA.id });
    expect(picked.body.purchase_requests).toMatchObject({ linked_explicitly: true, required: 1, complete: true });
    expect((await q<{ e: string }>(db, `SELECT procurement_entity_id AS e FROM gecol_pr_links WHERE gecol_record_id = $1`, [rec.id])).map((r) => r.e)).toEqual([prA.entity_id]);
    // a pick of an order of another site is ignored: the set derives as before
    const away = await createRec(await otherSite(db, proc), PROC);
    await pass('procurement', proc.entry, proc.approve, away.id, away.version);
    await db.query(`UPDATE register_records SET data = data || $1::jsonb WHERE id = $2`, [JSON.stringify({ procurement_record_id: away.id }), rec.id]);
    const kept = await gecol.entry.api.call('get', recPath('gecol', rec.id));
    expect(kept.body.data).toMatchObject({ pr_no: 'PR-A', procurement_record_id: prA.id });
    expect((await q(db, `SELECT procurement_entity_id FROM gecol_pr_links WHERE gecol_record_id = $1`, [rec.id])).length).toBe(1);
  });

  it('a new version keeps the adopted pick, not the whole unnamed set', async () => {
    const { hlc, fiber } = await hlcTeam();
    const prA = await createRec(hlc, { ...HLC_PR, pr_no: 'HPR-A', hlc_approval_date: '2026-01-12' });
    const prB = await createRec(hlc, { ...HLC_PR, pr_no: 'HPR-B', pr_date: '2026-01-06', hlc_approval_date: '2026-01-13' });
    await pass('procurement', hlc.entry, hlc.approve, prA.id, prA.version);
    await pass('procurement', hlc.entry, hlc.approve, prB.id, prB.version);
    const rec = await createRec(fiber, HLC);
    await db.query(`UPDATE register_records SET data = data || $1::jsonb WHERE id = $2`, [JSON.stringify({ procurement_record_id: prA.id }), rec.id]);
    const cur = (await q<{ version: number }>(db, `SELECT version FROM register_records WHERE id = $1`, [rec.id]))[0]!.version;
    const approved = await pass('hlc', fiber.entry, fiber.approve, rec.id, cur);   // a new version is made from the approved version in force
    const v2 = await post(fiber.entry.api, 'hlc', rec.id, 'versions', approved.version);
    expect(v2.body.purchase_requests).toMatchObject({ linked_explicitly: true, required: 1 });
    expect((await q<{ e: string }>(db, `SELECT procurement_entity_id AS e FROM hlc_pr_links WHERE hlc_record_id = $1`, [v2.body.id])).map((r) => r.e)).toEqual([prA.entity_id]);
  });
});
