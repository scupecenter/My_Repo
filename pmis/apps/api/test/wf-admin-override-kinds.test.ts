import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, etag, makeSite, makeTask, plainAdmin, setCell } from './wf-helpers';

/**
 * Migration 9539 (WF-09, WF-10, ADR 0004 item 10): the seven state kinds of the admin override of a task (unlock, skip, mark_na, accept_without_document,
 * accept_without_workflow, reopen, reassign), each flagged, audited, reversible. Region 6 holds the sites.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let lead: Actor;
const R = 6;
const REASON = 'Owner decision, recorded in the minutes';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  lead = await actor(app, db, { level: 'entry', grants: [...G('sites', 'view', 'edit'), ...G('tasks', 'view', 'edit')], regions: [R], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

interface Row { state: string; flag: boolean; version: number; level: number; pin: string | null; na: boolean; approved: string | null; aap: boolean; awaiting: string | null; lock: string | null }
const row = async (id: string): Promise<Row> => (await q<Row>(db,
  `SELECT state::text AS state, admin_override AS flag, version, current_level AS level, ball_in_court_user_id::text AS pin, is_na AS na, approved_date::text AS approved,
     admin_approved_as_is AS aap, awaiting_confirmation_of::text AS awaiting, lock_reason AS lock FROM task_instances WHERE id = $1`, [id]))[0]!;
const audit = (action: string, id: string) => q<{ is_admin_override: boolean; reason: string }>(db, 'SELECT is_admin_override, reason FROM audit_log WHERE action = $1 AND entity_id = $2', [action, id]);
const over = async (by: Actor, id: string, body: Record<string, unknown>) =>
  by.api.call('post', `/tasks/${id}/overrides`, { reason: REASON, ...body }, { 'If-Match': `"${(await row(id)).version}"` });
const revert = (by: Actor, oid: string) => by.api.call('post', `/overrides/${oid}/revert`, { reason: 'Taken back' });
const WF = `(SELECT id FROM workflow_definitions WHERE version = 1)`;

describe('who and how', () => {
  it('refuses a non-admin (403), a missing step-up (401) and a state the kind does not allow (409)', async () => {
    const site = await makeSite(db, R, { prefix: 'AOK' });
    const id = await makeTask(db, site, 'A1', 'entry');
    expect((await over(lead, id, { kind: 'skip' })).status).toBe(403);
    const noStep = await plainAdmin(app, db, false);
    const ns = await over(noStep, id, { kind: 'skip' });
    expect(ns.status).toBe(401);
    expect(ns.body.code).toBe('step_up_required');
    const unlockEntry = await over(admin, id, { kind: 'unlock' });
    expect(unlockEntry.status).toBe(409);
    const reopenEntry = await over(admin, id, { kind: 'reopen' });
    expect(reopenEntry.status).toBe(409);
    const noDocs = await over(admin, id, { kind: 'accept_without_document' });
    expect(noDocs.status).toBe(422);
    expect(noDocs.body.errors[0]).toMatchObject({ path: '/kind', code: 'nothing_missing' });
    const user = await over(admin, id, { kind: 'skip', reassign_to_user_id: lead.user.id });
    expect(user.status).toBe(422);
    const short = await over(admin, id, { kind: 'skip', reason: 'ab' });
    expect(short.status).toBe(422);
    expect(await row(id)).toMatchObject({ state: 'entry', flag: false });
  });
});

describe('unlock, skip and mark_na', () => {
  it('unlocks a locked task, flags it and reverts it', async () => {
    const site = await makeSite(db, R, { prefix: 'AOU' });
    const id = await makeTask(db, site, 'A2', 'locked');
    const res = await over(admin, id, { kind: 'unlock' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ kind: 'unlock', entity: 'task', revertible: true });
    expect(await row(id)).toMatchObject({ state: 'open', flag: true, level: 1 });
    expect((await audit('task_override_unlock', id))[0]).toMatchObject({ is_admin_override: true, reason: REASON });
    const rv = await revert(admin, res.body.id);
    expect(rv.status, JSON.stringify(rv.body)).toBe(200);
    expect(await row(id)).toMatchObject({ state: 'locked', flag: false, level: 0 });
    expect((await revert(admin, res.body.id)).status).toBe(409);
  });

  it('skips a task: the successor opens, and the revert puts the state back', async () => {
    const pairs = await q<{ pred: string; succ: string }>(db,
      `SELECT p.code AS pred, s.code AS succ FROM task_predecessors tp JOIN task_definitions p ON p.id = tp.predecessor_id JOIN task_definitions s ON s.id = tp.task_def_id
       WHERE s.workflow_id = ${WF} AND NOT s.is_milestone_task AND NOT p.is_milestone_task
         AND (SELECT count(*) FROM task_predecessors x WHERE x.task_def_id = s.id) = 1 ORDER BY p.code, s.code LIMIT 1`);
    expect(pairs.length).toBe(1);
    const site = await makeSite(db, R, { prefix: 'AOS' });
    const pred = await makeTask(db, site, pairs[0]!.pred, 'entry');
    const succ = await makeTask(db, site, pairs[0]!.succ, 'locked');
    const res = await over(admin, pred, { kind: 'skip' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await row(pred)).toMatchObject({ state: 'skipped', flag: true });
    const s = await row(succ);
    expect(s.state === 'open' || (s.state === 'locked' && (s.lock ?? '').startsWith('gate_closed:'))).toBe(true);
    expect(res.body.after.unlocked_task_ids).toBeInstanceOf(Array);
    const rv = await revert(admin, res.body.id);
    expect(rv.status, JSON.stringify(rv.body)).toBe(200);
    expect(await row(pred)).toMatchObject({ state: 'entry', flag: false, level: 1 });
    expect((await audit('task_override_reverted', pred)).length).toBeGreaterThanOrEqual(1);
  });

  it('marks a task N/A with the reason and restores it on revert', async () => {
    const site = await makeSite(db, R, { prefix: 'AON' });
    const id = await makeTask(db, site, 'A3', 'open');
    const res = await over(admin, id, { kind: 'mark_na', reason: 'The site has no such work' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await row(id)).toMatchObject({ state: 'na', na: true, flag: true });
    const na = await q<{ na_reason: string }>(db, 'SELECT na_reason FROM task_instances WHERE id = $1', [id]);
    expect(na[0]!.na_reason).toBe('The site has no such work');
    const done = await over(admin, id, { kind: 'skip' });
    expect(done.status).toBe(409);
    expect((await revert(admin, res.body.id)).status).toBe(200);
    expect(await row(id)).toMatchObject({ state: 'open', na: false, flag: false });
  });
});

describe('accept without the workflow', () => {
  it('approves a task at review as it is, and the revert returns it to review', async () => {
    const site = await makeSite(db, R, { prefix: 'AOA' });
    const id = await makeTask(db, site, 'A4', 'in_review');
    const res = await over(admin, id, { kind: 'accept_without_workflow' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await row(id)).toMatchObject({ state: 'approved', aap: true, flag: true });
    expect(res.body.revertible).toBe(true);
    const rv = await revert(admin, res.body.id);
    expect(rv.status, JSON.stringify(rv.body)).toBe(200);
    expect(await row(id)).toMatchObject({ state: 'in_review', aap: false, approved: null });
  });
});

describe('reopen', () => {
  it('returns an approved task to entry, marks the approved milestone that depends on it, and the revert clears the mark', async () => {
    const pairs = await q<{ pred: string; ms: string }>(db,
      `SELECT p.code AS pred, m.code AS ms FROM task_predecessors tp JOIN task_definitions p ON p.id = tp.predecessor_id JOIN task_definitions m ON m.id = tp.task_def_id
       WHERE m.workflow_id = ${WF} AND m.is_milestone_task AND NOT p.is_milestone_task ORDER BY m.code, p.code LIMIT 1`);
    expect(pairs.length).toBe(1);
    const site = await makeSite(db, R, { prefix: 'AOR' });
    const pred = await makeTask(db, site, pairs[0]!.pred, 'approved', { actualDate: '2026-03-01' });
    const ms = await makeTask(db, site, pairs[0]!.ms, 'approved', { actualDate: '2026-03-02' });
    const res = await over(admin, pred, { kind: 'reopen' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await row(pred)).toMatchObject({ state: 'entry', level: 1, flag: true, approved: null });
    expect((await q<{ d: string }>(db, 'SELECT actual_date::text AS d FROM task_instances WHERE id = $1', [pred]))[0]!.d).toBe('2026-03-01');
    expect(await row(ms)).toMatchObject({ state: 'approved', awaiting: pred });
    expect(res.body.after.awaiting_confirmation_task_ids).toContain(ms);
    const rv = await revert(admin, res.body.id);
    expect(rv.status, JSON.stringify(rv.body)).toBe(200);
    expect(await row(pred)).toMatchObject({ state: 'approved', flag: false });
    expect((await row(ms)).awaiting).toBeNull();
    // reopened again, then closed by another route (N/A): the mark goes
    const again = await over(admin, pred, { kind: 'reopen' });
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    expect((await row(ms)).awaiting).toBe(pred);
    expect((await over(admin, pred, { kind: 'mark_na' })).status).toBe(201);
    expect((await row(ms)).awaiting).toBeNull();
  });

  it('cannot be reverted once the task moved on', async () => {
    const site = await makeSite(db, R, { prefix: 'AOR' });
    const id = await makeTask(db, site, 'A5', 'approved', { actualDate: '2026-03-01' });
    const res = await over(admin, id, { kind: 'reopen' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const next = await over(admin, id, { kind: 'skip' });
    expect(next.status).toBe(201);
    const stale = await revert(admin, res.body.id);
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('override_not_revertible');
  });
});

describe('reassign', () => {
  it('pins the task to an eligible user, refuses one who is not, and reverts', async () => {
    const site = await makeSite(db, R, { prefix: 'AOP' });
    const id = await makeTask(db, site, 'A6', 'entry');
    await setCell(db, 'A6', R, 'entry', { user: [lead.user.id] });
    const stranger = await plainAdmin(app, db, false);
    const no = await over(admin, id, { kind: 'reassign', reassign_to_user_id: stranger.user.id });
    expect(no.status).toBe(422);
    expect(no.body.errors[0]).toMatchObject({ path: '/reassign_to_user_id', code: 'not_eligible' });
    const res = await over(admin, id, { kind: 'reassign', reassign_to_user_id: lead.user.id });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await row(id)).toMatchObject({ pin: lead.user.id, flag: true, state: 'entry' });
    expect((await over(admin, id, { kind: 'reassign', reassign_to_user_id: lead.user.id })).status).toBe(422);
    const rv = await revert(admin, res.body.id);
    expect(rv.status, JSON.stringify(rv.body)).toBe(200);
    expect(await row(id)).toMatchObject({ pin: null, flag: false });
  });
});
