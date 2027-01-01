import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, actor, addAssignment, groupWith, makeSite, makeTask, plainAdmin, setCell, etag } from './wf-helpers';

/**
 * The approval engine: Entry -> Review -> Approve, path snapshot (B7), self-skip and self-approval (B5), rejection after a skip (B6),
 * no holder (B10), group claim, all-members votes, optimistic locking, audit. Region 5 (Benghazi) and the tasks A1..A4 of workflow v1;
 * every test builds its own site, users and matrix cells.
 */
const REGION = 5;
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

interface Flow {
  site: { id: string; code: string; region: number };
  taskId: string;
}

/** A task of the site in the given state with the holders of the levels (L1 entry, L2 approve; review only for a 3-level snapshot). */
async function flow(code: string, holders: { entry: Actor[]; review: Actor[]; approve: Actor[] }, state = 'open', actualDate: string | null = '2026-01-05', snapshot?: number): Promise<Flow> {
  const site = await makeSite(db, REGION);
  const taskId = await makeTask(db, site, code, state, { actualDate });
  // a task submitted before migration 0032 carries a snapshot of 1 to 3 levels (B7); the engine reads exactly these marks
  if (snapshot !== undefined) await db.query('UPDATE task_instances SET levels_required = $2, path_frozen_at = now() WHERE id = $1', [taskId, snapshot]);
  for (const kind of ['entry', 'review', 'approve'] as const) {
    await setCell(db, code, REGION, kind, { user: holders[kind].map((h) => h.user.id) });
  }
  return { site, taskId };
}

const get = async (a: Actor, id: string) => (await a.api.call('get', `/tasks/${id}`)).body;
const act = (a: Actor, id: string, verb: string, version: number | string, body: unknown = {}) =>
  a.api.call('post', `/tasks/${id}/${verb}`, body, { 'If-Match': `"${version}"` });

describe('two levels with two different people', () => {
  it('start, submit and approve; approval needs step-up; the successors unlock; the audit rows carry via', async () => {
    const e = await actor(app, db, { level: 'entry' });
    const a = await actor(app, db, { level: 'approve', stepUp: false });
    const f = await flow('A1', { entry: [e], review: [], approve: [a] });
    const site = f.site;
    const a2 = await makeTask(db, site, 'A2', 'locked');
    await setCell(db, 'A2', REGION, 'entry', { user: [e.user.id] });
    const a3 = await makeTask(db, site, 'A3', 'locked');
    const a4 = await makeTask(db, site, 'A4', 'locked');

    const t = await get(e, f.taskId);
    expect(t.state).toBe('open');
    expect(t.levels_required).toBe(2);
    expect(t.ball_in_court).toMatchObject({ level_kind: 'entry', level_code: 'L1' });

    let res = await act(e, f.taskId, 'start', t.version, { via: 'button' });
    expect(res.status).toBe(200);
    res = await act(e, f.taskId, 'submit', res.body.task.version, { note: 'ready', via: 'drag' });
    expect(res.status).toBe(200);
    expect(res.body.task.state).toBe('in_approval');
    expect(res.body.task.current_level).toBe(2);
    expect(res.body.task.levels_required).toBe(2);
    expect(res.body.task.ball_in_court).toMatchObject({ level_kind: 'approve', level_code: 'L2' });
    expect(res.body.task.approval_path.map((l: { level_code: string }) => l.level_code)).toEqual(['L1', 'L2']);
    expect(res.body.skipped_levels).toEqual([]);

    // there is no review step; the entry holder cannot approve
    expect((await act(e, f.taskId, 'review', res.body.task.version)).status).toBe(409);
    expect((await act(e, f.taskId, 'approve', res.body.task.version)).status).toBe(403);

    const tVer = res.body.task.version;
    const noStep = await act(a, f.taskId, 'approve', tVer);
    expect(noStep.status).toBe(401);
    expect(noStep.body.code).toBe('step_up_required');
    expect((await a.api.stepUp(a.user.password)).status).toBe(200);
    res = await act(a, f.taskId, 'approve', tVer, { via: 'bulk' });
    expect(res.status).toBe(200);
    expect(res.body.task.state).toBe('approved');
    expect(res.body.unlocked_task_ids.sort()).toEqual([a2, a3].sort());
    expect((await get(e, a4)).state).toBe('locked');
    expect((await get(e, a4)).lock_reasons[0].ref_code).toBe('A2');

    const hist = await e.api.call('get', `/tasks/${f.taskId}/history`);
    expect(hist.body.items.map((x: { action: string }) => x.action)).toEqual(['start', 'submit', 'approve']);
    const audit = await db.query(`SELECT action, after FROM audit_log WHERE entity_type = 'task' AND entity_id = $1 ORDER BY id`, [f.taskId]);
    expect(audit.rows.map((x) => x.action)).toEqual(['task_start', 'task_submit', 'sla_negative_duration', 'task_approve']);
    expect(audit.rows.filter((x) => x.action !== 'sla_negative_duration').map((x) => x.after.via)).toEqual(['button', 'drag', 'bulk']);
    // the unlock of a successor is not a user action: it carries no via
    const unlock = await db.query(`SELECT after FROM audit_log WHERE action = 'task_unlock' AND entity_id = $1`, [a2]);
    expect(unlock.rows[0].after.via).toBeUndefined();
  });
});

describe('a task submitted on a 3-level snapshot (before migration 0032) finishes on it', () => {
  it('start, submit, review and approve; approval needs step-up; the successors unlock', async () => {
    const e = await actor(app, db, { level: 'entry' });
    const r = await actor(app, db, { level: 'review' });
    const a = await actor(app, db, { level: 'approve', stepUp: false });
    const f = await flow('A1', { entry: [e], review: [r], approve: [a] }, 'open', '2026-01-05', 3);
    const site = f.site;
    const a2 = await makeTask(db, site, 'A2', 'locked');
    await setCell(db, 'A2', REGION, 'entry', { user: [e.user.id] });
    const a3 = await makeTask(db, site, 'A3', 'locked');
    const a4 = await makeTask(db, site, 'A4', 'locked');

    const t = await get(e, f.taskId);
    expect(t.state).toBe('open');
    expect(t.levels_required).toBe(3);
    expect(t.allowed_actions.map((x: { action: string }) => x.action)).toContain('start');
    expect(t.ball_in_court.level_kind).toBe('entry');

    let res = await act(e, f.taskId, 'start', t.version);
    expect(res.status).toBe(200);
    expect(res.body.task.state).toBe('entry');
    expect(res.body.task.actual_start).toBeTruthy();
    expect(etag(res)).toBe(`"${res.body.task.version}"`);

    res = await act(e, f.taskId, 'submit', res.body.task.version, { note: 'ready' });
    expect(res.status).toBe(200);
    expect(res.body.task.state).toBe('in_review');
    expect(res.body.task.current_level).toBe(2);
    expect(res.body.skipped_levels).toEqual([]);

    // the entry holder cannot also review, the reviewer can
    expect((await act(e, f.taskId, 'review', res.body.task.version)).status).toBe(403);
    res = await act(r, f.taskId, 'review', res.body.task.version);
    expect(res.status).toBe(200);
    expect(res.body.task.state).toBe('in_approval');

    // final approval: step-up first
    const tVer = res.body.task.version;
    const noStep = await act(a, f.taskId, 'approve', tVer);
    expect(noStep.status).toBe(401);
    expect(noStep.body.code).toBe('step_up_required');
    expect((await a.api.stepUp(a.user.password)).status).toBe(200);
    res = await act(a, f.taskId, 'approve', tVer);
    expect(res.status).toBe(200);
    expect(res.body.task.state).toBe('approved');
    expect(res.body.task.approved_date).toBeTruthy();
    expect(res.body.unlocked_task_ids.sort()).toEqual([a2, a3].sort());
    // A4 needs A2 as well
    expect((await get(e, a4)).state).toBe('locked');
    expect((await get(e, a4)).lock_reasons[0].ref_code).toBe('A2');
    expect((await get(e, a2)).state).toBe('open');

    const hist = await e.api.call('get', `/tasks/${f.taskId}/history`);
    expect(hist.body.items.map((x: { action: string }) => x.action)).toEqual(['start', 'submit', 'review', 'approve']);
    expect(hist.body.items[3].stepup_verified).toBe(true);

    // audit with before and after values
    const audit = await db.query(`SELECT action, before, after, actor_id FROM audit_log WHERE entity_type = 'task' AND entity_id = $1 ORDER BY id`, [f.taskId]);
    // the fixture's actual date (2026-01-05) is before the clock start (the day the task opened): Q82 writes its data-quality audit row at the approval
    expect(audit.rows.map((x) => x.action)).toEqual(['task_start', 'task_submit', 'task_review', 'sla_negative_duration', 'task_approve']);
    const approve = audit.rows[4];
    expect(approve.before.state).toBe('in_approval');
    expect(approve.after.state).toBe('approved');
    expect(approve.actor_id).toBe(a.user.id);
    const unlockAudit = await db.query(`SELECT before, after FROM audit_log WHERE action = 'task_unlock' AND entity_id = $1`, [a2]);
    expect(unlockAudit.rows[0].before.state).toBe('locked');
    expect(unlockAudit.rows[0].after.state).toBe('open');
  });

  it('refuses a stale or missing If-Match, a user who is not a holder, and a user outside the region or module', async () => {
    const e = await actor(app, db, { level: 'entry' });
    const other = await actor(app, db, { level: 'entry' });
    const elsewhere = await actor(app, db, { level: 'entry', regions: [1] });
    const noModule = await actor(app, db, { level: 'entry', grants: [['warehouse', 'view']] });
    const viewOnly = await actor(app, db, { level: 'entry', grants: [['sites', 'view']] });
    const f = await flow('A1', { entry: [e, viewOnly], review: [e], approve: [e] });
    const t = await get(e, f.taskId);

    const missing = await e.api.call('post', `/tasks/${f.taskId}/start`, {});
    expect(missing.status).toBe(428);
    expect(missing.body.code).toBe('precondition_required');
    const stale = await act(e, f.taskId, 'start', t.version + 5);
    expect(stale.status).toBe(412);
    expect(stale.body.code).toBe('precondition_failed');

    const notHolder = await act(other, f.taskId, 'start', t.version);
    expect(notHolder.status).toBe(403);
    expect(notHolder.body.code).toBe('not_eligible_holder');
    const wrongRegion = await act(elsewhere, f.taskId, 'start', t.version);
    expect(wrongRegion.status).toBe(404);
    expect((await elsewhere.api.call('get', `/tasks/${f.taskId}`)).status).toBe(404);
    const wrongModule = await noModule.api.call('get', `/tasks/${f.taskId}`);
    expect(wrongModule.status).toBe(403);
    expect(wrongModule.body.code).toBe('module_forbidden');
    // a holder of the cell who lacks the edit grant is refused by the grid, not by the matrix
    const noEdit = await act(viewOnly, f.taskId, 'start', t.version);
    expect(noEdit.status).toBe(403);
    expect(noEdit.body.code).toBe('action_forbidden');

    expect((await act(e, f.taskId, 'start', t.version)).status).toBe(200);
    // the same version again: stale now
    expect((await act(e, f.taskId, 'start', t.version)).status).toBe(412);
    // the state no longer allows start
    const t2 = await get(e, f.taskId);
    const wrongState = await act(e, f.taskId, 'start', t2.version);
    expect(wrongState.status).toBe(409);
    expect(wrongState.body.code).toBe('invalid_transition');
  });

  it('saves entry data and refuses a future actual date; submit lists the missing fields and slots', async () => {
    const e = await actor(app, db, { level: 'entry' });
    const f = await flow('A1', { entry: [e], review: [e], approve: [e] }, 'entry', null);
    let t = await get(e, f.taskId);
    expect(t.missing_for_submit).toEqual(['actual_date']);
    const submit = t.allowed_actions.find((x: { action: string }) => x.action === 'submit');
    expect(submit.disabled_reason).toContain('actual_date');
    let res = await act(e, f.taskId, 'submit', t.version);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('mandatory_fields_missing');
    expect(res.body.missing).toEqual(['actual_date']);

    const future = await e.api.call('patch', `/tasks/${f.taskId}`, { actual_date: '2035-12-30' }, { 'If-Match': `"${t.version}"` });
    expect(future.status).toBe(422);
    expect(future.body.errors[0].path).toBe('/actual_date');
    const noIfMatch = await e.api.call('patch', `/tasks/${f.taskId}`, { actual_date: '2026-01-05' });
    expect(noIfMatch.status).toBe(428);
    const empty = await e.api.call('patch', `/tasks/${f.taskId}`, {}, { 'If-Match': `"${t.version}"` });
    expect(empty.status).toBe(422);
    const saved = await e.api.call('patch', `/tasks/${f.taskId}`, { actual_date: '2026-01-05', values: { result: 'ok' } }, { 'If-Match': `"${t.version}"` });
    expect(saved.status).toBe(200);
    expect(saved.body.actual_date).toBe('2026-01-05');
    expect(saved.body.values.result).toBe('ok');
    expect(saved.body.version).toBe(t.version + 1);

    // a mandatory document type placed on the task blocks the submission until its slot has a file
    const dt = await db.query(`INSERT INTO document_types (code, name_en, updated_at) VALUES ($1, 'Test doc', now()) RETURNING id`, [`WFD${Date.now() % 100000}`]);
    const docCode = (await db.query('SELECT code FROM document_types WHERE id = $1', [dt.rows[0].id])).rows[0].code as string;
    const td = await db.query(`SELECT id FROM task_definitions td WHERE code = 'A1' AND workflow_id = (SELECT id FROM workflow_definitions WHERE version = 1)`);
    await db.query(`INSERT INTO document_type_placements (doc_type_id, kind, task_def_id) VALUES ($1, 'task', $2)`, [dt.rows[0].id, td.rows[0].id]);
    try {
      t = await get(e, f.taskId);
      expect(t.missing_for_submit).toEqual([docCode]);
      res = await act(e, f.taskId, 'submit', t.version);
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('mandatory_slots_missing');
      expect(res.body.missing).toEqual([docCode]);
    } finally {
      await db.query('DELETE FROM document_type_placements WHERE doc_type_id = $1', [dt.rows[0].id]);
    }
  });
});

describe('self-skip and self-approval (B5)', () => {
  it('skips the middle level of a 3-level snapshot when the submitter also holds it, logs the skip and goes to the approver', async () => {
    const p = await actor(app, db, { level: 'review' });
    const q = await actor(app, db, { level: 'approve' });
    const f = await flow('A1', { entry: [p], review: [p], approve: [q] }, 'entry', '2026-01-05', 3);
    const t = await get(p, f.taskId);
    const submit = t.allowed_actions.find((x: { action: string }) => x.action === 'submit');
    expect(submit.will_skip_to).toBe(3);
    expect(submit.final).toBe(false);
    expect(t.approval_path[1].will_skip).toBe(true);

    const res = await act(p, f.taskId, 'submit', t.version);
    expect(res.status).toBe(200);
    expect(res.body.skipped_levels).toEqual([2]);
    expect(res.body.task.state).toBe('in_approval');
    expect(res.body.task.approval_path.map((l: { status: string }) => l.status)).toEqual(['done', 'skipped', 'current']);
    const hist = await p.api.call('get', `/tasks/${f.taskId}/history`);
    expect(hist.body.items.map((x: { action: string; level: number }) => `${x.action}:${x.level}`)).toEqual(['submit:1', 'auto_skip:2']);
    expect(hist.body.items[1].note).toBe('level skipped: same holder');
    expect(hist.body.items[1].self_approval).toBe(false);
    const audit = await db.query(`SELECT action, after FROM audit_log WHERE entity_id = $1 AND action = 'task_auto_skip'`, [f.taskId]);
    expect(audit.rowCount).toBe(1);
    expect(audit.rows[0].after.level).toBe(2);
  });

  it('a person who holds L1 and L2 approves with their submission: step-up, flagged as self-approval', async () => {
    const p = await actor(app, db, { level: 'approve', stepUp: false });
    const f = await flow('A1', { entry: [p], review: [], approve: [p] }, 'entry');
    const t = await get(p, f.taskId);
    expect(t.levels_required).toBe(2);
    expect(t.allowed_actions.find((x: { action: string }) => x.action === 'submit')).toMatchObject({ final: true, step_up: true });
    const blocked = await act(p, f.taskId, 'submit', t.version);
    expect(blocked.status).toBe(401);
    expect(blocked.body.code).toBe('step_up_required');
    expect((await get(p, f.taskId)).state).toBe('entry'); // nothing happened
    await p.api.stepUp(p.user.password);
    const res = await act(p, f.taskId, 'submit', t.version);
    expect(res.status).toBe(200);
    expect(res.body.task.state).toBe('approved');
    expect(res.body.skipped_levels).toEqual([2]);
    const hist = await p.api.call('get', `/tasks/${f.taskId}/history`);
    expect(hist.body.items.map((x: { action: string }) => x.action)).toEqual(['submit', 'auto_skip']);
    expect(hist.body.items.every((x: { self_approval: boolean }) => x.self_approval)).toBe(true);
    const audit = await db.query(`SELECT after FROM audit_log WHERE entity_id = $1 AND action = 'task_submit'`, [f.taskId]);
    expect(audit.rows[0].after.self_approval_flag).toBe(true);
  });

  it('a person who holds every level of a 3-level snapshot approves with their submission: step-up, flagged as self-approval', async () => {
    const p = await actor(app, db, { level: 'approve', stepUp: false });
    const f = await flow('A1', { entry: [p], review: [p], approve: [p] }, 'entry', '2026-01-05', 3);
    const t = await get(p, f.taskId);
    const submit = t.allowed_actions.find((x: { action: string }) => x.action === 'submit');
    expect(submit).toMatchObject({ final: true, step_up: true });

    const blocked = await act(p, f.taskId, 'submit', t.version);
    expect(blocked.status).toBe(401);
    expect(blocked.body.code).toBe('step_up_required');
    expect((await get(p, f.taskId)).state).toBe('entry'); // nothing happened

    await p.api.stepUp(p.user.password);
    const res = await act(p, f.taskId, 'submit', t.version);
    expect(res.status).toBe(200);
    expect(res.body.task.state).toBe('approved');
    expect(res.body.skipped_levels).toEqual([2, 3]);
    const hist = await p.api.call('get', `/tasks/${f.taskId}/history`);
    expect(hist.body.items.map((x: { action: string }) => x.action)).toEqual(['submit', 'auto_skip', 'auto_skip']);
    expect(hist.body.items.every((x: { self_approval: boolean }) => x.self_approval)).toBe(true);
    expect(hist.body.items[0].stepup_verified).toBe(true);
    const row = await db.query('SELECT self_approval FROM task_instances WHERE id = $1', [f.taskId]);
    expect(row.rows[0].self_approval).toBe(true);
    const audit = await db.query(`SELECT after FROM audit_log WHERE entity_id = $1 AND action = 'task_submit'`, [f.taskId]);
    expect(audit.rows[0].after.self_approval_flag).toBe(true);
    expect(audit.rows[0].after.state).toBe('approved');
  });

  it('the middle holder of a 3-level snapshot who also holds the approve level completes the task with the review: step-up, flagged', async () => {
    const e = await actor(app, db, { level: 'entry' });
    const p = await actor(app, db, { level: 'approve', stepUp: false });
    const f = await flow('A1', { entry: [e], review: [p], approve: [p] }, 'in_review', '2026-01-05', 3);
    const t = await get(p, f.taskId);
    expect(t.allowed_actions.find((x: { action: string }) => x.action === 'review')).toMatchObject({ final: true, step_up: true });
    const blocked = await act(p, f.taskId, 'review', t.version);
    expect(blocked.status).toBe(401);
    expect(blocked.body.step_up_method).toBe('password');
    await p.api.stepUp(p.user.password);
    const res = await act(p, f.taskId, 'review', t.version);
    expect(res.status).toBe(200);
    expect(res.body.task.state).toBe('approved');
    expect(res.body.skipped_levels).toEqual([3]);
    const hist = await p.api.call('get', `/tasks/${f.taskId}/history`);
    expect(hist.body.items.map((x: { action: string; self_approval: boolean }) => `${x.action}:${x.self_approval}`)).toEqual(['review:true', 'auto_skip:true']);
  });

  it('a task submitted on a one-level snapshot: the submission is the final approval and needs step-up', async () => {
    const p = await actor(app, db, { level: 'approve' });
    const f = await flow('A3', { entry: [p], review: [], approve: [] }, 'entry', '2026-01-05', 1);
    const t = await get(p, f.taskId);
    expect(t.levels_required).toBe(1);
    const res = await act(p, f.taskId, 'submit', t.version);
    expect(res.status).toBe(200);
    expect(res.body.task.state).toBe('approved');
    const row = await db.query('SELECT self_approval, levels_required FROM task_instances WHERE id = $1', [f.taskId]);
    expect(row.rows[0]).toEqual({ self_approval: true, levels_required: 1 });
  });
});

describe('rejection back to L1 (B6)', () => {
  it('needs a note, returns to L1 (the person who acted), and keeps the note in the comment thread', async () => {
    const e = await actor(app, db, { level: 'entry' });
    const a = await actor(app, db, { level: 'approve' });
    const f = await flow('A1', { entry: [e], review: [], approve: [a] }, 'entry');
    let t = await get(e, f.taskId);
    t = (await act(e, f.taskId, 'submit', t.version)).body.task;
    expect(t.state).toBe('in_approval');

    const noNote = await act(a, f.taskId, 'reject', t.version, {});
    expect(noNote.status).toBe(422);
    expect(noNote.body.code).toBe('note_required');
    expect((await act(a, f.taskId, 'reject', t.version, { note: '   ' })).status).toBe(422);
    // the entry holder cannot reject at L2
    expect((await act(e, f.taskId, 'reject', t.version, { note: 'x' })).status).toBe(403);

    const rej = await act(a, f.taskId, 'reject', t.version, { note: 'date does not match the SAR', via: 'drag' });
    expect(rej.status).toBe(200);
    expect(rej.body.returned_to_level).toBe(1);
    expect(rej.body.task.state).toBe('entry');
    expect(rej.body.task.return_count).toBe(1);
    expect(rej.body.task.last_return_note).toBe('date does not match the SAR');
    expect(rej.body.task.ball_in_court.claimed_by.id).toBe(e.user.id);
    // L1 cannot be rejected
    expect((await act(e, f.taskId, 'reject', rej.body.task.version, { note: 'x' })).status).toBe(409);

    const comments = await e.api.call('get', `/tasks/${f.taskId}/comments`);
    expect(comments.body.items).toHaveLength(1);
    expect(comments.body.items[0]).toMatchObject({ body: 'date does not match the SAR', is_rejection_note: true });
    expect(comments.body.items[0].author.id).toBe(a.user.id);
    const notif = await db.query(`SELECT user_id FROM notifications WHERE task_id = $1 AND kind = 'task_rejected' ORDER BY created_at`, [f.taskId]);
    expect(notif.rows.map((n) => n.user_id)).toEqual([e.user.id]);
    const audit = await db.query(`SELECT before, after, reason FROM audit_log WHERE entity_id = $1 AND action = 'task_reject' ORDER BY id`, [f.taskId]);
    expect(audit.rows[0].before.state).toBe('in_approval');
    expect(audit.rows[0].after.state).toBe('entry');
    expect(audit.rows[0].after.via).toBe('drag');
    expect(audit.rows[0].reason).toBe('date does not match the SAR');
  });

  it('a 3-level snapshot goes one level back at a time to the person who acted', async () => {
    const e = await actor(app, db, { level: 'entry' });
    const r = await actor(app, db, { level: 'review' });
    const a = await actor(app, db, { level: 'approve' });
    const f = await flow('A1', { entry: [e], review: [r], approve: [a] }, 'entry', '2026-01-05', 3);
    let t = await get(e, f.taskId);
    t = (await act(e, f.taskId, 'submit', t.version)).body.task;
    t = (await act(r, f.taskId, 'review', t.version)).body.task;
    expect(t.state).toBe('in_approval');

    const noNote = await act(a, f.taskId, 'reject', t.version, {});
    expect(noNote.status).toBe(422);
    expect(noNote.body.code).toBe('note_required');
    expect((await act(a, f.taskId, 'reject', t.version, { note: '   ' })).status).toBe(422);
    // the entry holder cannot reject at the approve level
    expect((await act(e, f.taskId, 'reject', t.version, { note: 'x' })).status).toBe(403);

    const rej = await act(a, f.taskId, 'reject', t.version, { note: 'date does not match the SAR' });
    expect(rej.status).toBe(200);
    expect(rej.body.returned_to_level).toBe(2);
    expect(rej.body.task.state).toBe('in_review');
    expect(rej.body.task.return_count).toBe(1);
    expect(rej.body.task.last_return_note).toBe('date does not match the SAR');
    expect(rej.body.task.ball_in_court.claimed_by.id).toBe(r.user.id);

    const comments = await e.api.call('get', `/tasks/${f.taskId}/comments`);
    expect(comments.body.items).toHaveLength(1);
    expect(comments.body.items[0]).toMatchObject({ body: 'date does not match the SAR', is_rejection_note: true });
    expect(comments.body.items[0].author.id).toBe(a.user.id);

    // the reviewer rejects too: back to entry
    const rej2 = await act(r, f.taskId, 'reject', rej.body.task.version, { note: 'attach the signed form', rejected_slots: [] });
    expect(rej2.body.task.state).toBe('entry');
    expect(rej2.body.task.current_level).toBe(1);
    expect(rej2.body.task.return_count).toBe(2);
    // entry level cannot be rejected
    expect((await act(e, f.taskId, 'reject', rej2.body.task.version, { note: 'x' })).status).toBe(409);
    const notif = await db.query(`SELECT user_id, kind FROM notifications WHERE task_id = $1 AND kind = 'task_rejected' ORDER BY created_at`, [f.taskId]);
    expect(notif.rows.map((n) => n.user_id)).toEqual([r.user.id, e.user.id]);
    const audit = await db.query(`SELECT before, after, reason FROM audit_log WHERE entity_id = $1 AND action = 'task_reject' ORDER BY id`, [f.taskId]);
    expect(audit.rows[0].before.state).toBe('in_approval');
    expect(audit.rows[0].after.state).toBe('in_review');
    expect(audit.rows[0].reason).toBe('date does not match the SAR');
  });

  it('after a skip on a 3-level snapshot the rejection returns to the person who actually acted, who resubmits; the skip is applied and logged again', async () => {
    const p = await actor(app, db, { level: 'review' }); // holds entry and review
    const colleague = await actor(app, db, { level: 'entry' }); // also an entry holder, must not receive the task
    const q = await actor(app, db, { level: 'approve' });
    const f = await flow('A1', { entry: [p, colleague], review: [p], approve: [q] }, 'entry', '2026-01-05', 3);
    let t = await get(p, f.taskId);
    let res = await act(p, f.taskId, 'submit', t.version);
    expect(res.body.skipped_levels).toEqual([2]);
    t = res.body.task;

    res = await act(q, f.taskId, 'reject', t.version, { note: 'wrong coordinates' });
    expect(res.status).toBe(200);
    // not level 2 (skipped), but level 1, pinned to P
    expect(res.body.returned_to_level).toBe(1);
    expect(res.body.task.state).toBe('entry');
    expect(res.body.task.ball_in_court.claimed_by.id).toBe(p.user.id);
    t = res.body.task;

    // the colleague holds the entry level but the task is with P
    const taken = await act(colleague, f.taskId, 'submit', t.version);
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe('already_claimed');
    expect(taken.body.claimed_by.id).toBe(p.user.id);

    res = await act(p, f.taskId, 'submit', t.version, { note: 'fixed' });
    expect(res.status).toBe(200);
    expect(res.body.skipped_levels).toEqual([2]);
    expect(res.body.task.state).toBe('in_approval');
    const hist = await p.api.call('get', `/tasks/${f.taskId}/history`);
    expect(hist.body.items.map((x: { action: string; level: number }) => `${x.action}:${x.level}`)).toEqual([
      'submit:1', 'auto_skip:2', 'reject:3', 'submit:1', 'auto_skip:2',
    ]);
    const skips = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE entity_id = $1 AND action = 'task_auto_skip'`, [f.taskId]);
    expect(skips.rows[0].n).toBe(2);
  });
});

describe('the level path is snapshotted at the first submission (B7)', () => {
  it('the number of levels is fixed at 2 and cannot be set to 1 or 3; a task submitted on an older snapshot keeps it, also after a rejection', async () => {
    const e = await actor(app, db, { level: 'entry' });
    const r = await actor(app, db, { level: 'approve' });
    const a = await actor(app, db, { level: 'approve' });
    const f = await flow('A2', { entry: [e], review: [r], approve: [a] }, 'entry', '2026-01-05', 3); // submitted before migration 0032
    const g = await flow('A4', { entry: [e], review: [r], approve: [a] }, 'entry');
    for (const n of [1, 3]) {
      await expect(db.query(`UPDATE task_definitions SET approval_levels = ${n} WHERE code IN ('A2', 'A4')`)).rejects.toThrow(/two_levels/);
    }

    let t = await get(e, f.taskId);
    expect(t.levels_required).toBe(3);
    t = (await act(e, f.taskId, 'submit', t.version)).body.task;
    expect(t.state).toBe('in_review');
    expect(t.levels_required).toBe(3);
    expect(t.approval_path).toHaveLength(3);
    t = (await act(r, f.taskId, 'review', t.version)).body.task;
    expect(t.state).toBe('in_approval');
    // a rejection back to entry and a resubmission keep the snapshot
    let rej = await act(a, f.taskId, 'reject', t.version, { note: 'again' });
    rej = await act(r, f.taskId, 'reject', rej.body.task.version, { note: 'again please' });
    expect(rej.body.task.state).toBe('entry');
    const again = await act(e, f.taskId, 'submit', rej.body.task.version);
    expect(again.body.task.state).toBe('in_review');
    expect(again.body.task.levels_required).toBe(3);

    // a task not yet submitted follows the fixed path: L1 then L2, no middle level
    const notSubmitted = await get(e, g.taskId);
    expect(notSubmitted.levels_required).toBe(2);
    expect(notSubmitted.approval_path.map((l: { kind: string }) => l.kind)).toEqual(['entry', 'approve']);
    const sub = await act(e, g.taskId, 'submit', notSubmitted.version);
    expect(sub.body.task.state).toBe('in_approval');
    expect(sub.body.task.levels_required).toBe(2);
    expect((await act(r, g.taskId, 'review', sub.body.task.version)).status).toBe(409); // L2 has no middle step
  });
});

describe('a level with no eligible holder (B10)', () => {
  it('goes to the System Admins as "no holder" and is never skipped', async () => {
    const p = await actor(app, db, { level: 'approve' });
    const admin = await plainAdmin(app, db);
    // the L2 cell names a user who cannot hold it (no assignment): nobody can act
    const nobody = await actor(app, db, { level: 'view', regions: [1] });
    const f = await flow('A1', { entry: [p], review: [], approve: [nobody] }, 'entry');
    let t = await get(p, f.taskId);
    const res = await act(p, f.taskId, 'submit', t.version);
    t = res.body.task;
    // L2 has no holder: it is not skipped, the task waits
    expect(res.body.skipped_levels).toEqual([]);
    expect(t.state).toBe('in_approval');
    expect(t.ball_in_court.no_eligible_holder).toBe(true);

    const notified = await db.query(`SELECT user_id FROM notifications WHERE task_id = $1 AND kind = 'no_eligible_holder'`, [f.taskId]);
    expect(notified.rowCount).toBeGreaterThan(0);
    expect(notified.rows.map((n) => n.user_id)).toContain(admin.user.id);

    const inbox = await admin.api.call('get', `/approvals?tab=approve&q=${f.site.code}`);
    expect(inbox.status).toBe(200);
    expect(inbox.body.items).toHaveLength(1);
    expect(inbox.body.items[0].task.id).toBe(f.taskId);
    expect(inbox.body.items[0].task.ball_in_court.no_eligible_holder).toBe(true);
    // not in the inbox of anyone else
    expect((await p.api.call('get', `/approvals?q=${f.site.code}`)).body.items).toHaveLength(0);
    // the submitter cannot approve their own task
    await p.api.stepUp(p.user.password);
    expect((await act(p, f.taskId, 'approve', t.version)).status).toBe(403);
    // a System Admin can act on it
    const done = await act(admin, f.taskId, 'approve', t.version);
    expect(done.status).toBe(200);
    expect(done.body.task.state).toBe('approved');
  });
});

describe('group levels', () => {
  it('any one member claims the level; the others cannot act until it is released', async () => {
    const e = await actor(app, db, { level: 'entry' });
    const m1 = await actor(app, db, { level: 'approve' });
    const m2 = await actor(app, db, { level: 'approve' });
    const outsider = await actor(app, db, { level: 'approve' });
    const group = await groupWith(db, [m1.user.id, m2.user.id]);
    const f = await flow('A1', { entry: [e], review: [], approve: [] }, 'in_approval');
    await setCell(db, 'A1', REGION, 'review', { group: [group] });
    await setCell(db, 'A1', REGION, 'approve', { group: [group] });

    let t = await get(m1, f.taskId);
    expect(t.ball_in_court.holders.map((h: { kind: string }) => h.kind)).toEqual(['group']);
    expect(t.allowed_actions.map((x: { action: string }) => x.action)).toContain('claim');
    // both members see it in the inbox, the outsider does not
    for (const m of [m1, m2]) {
      const inbox = await m.api.call('get', `/approvals?q=${f.site.code}`);
      expect(inbox.body.items).toHaveLength(1);
      expect(inbox.body.items[0].via_group.id).toBe(group);
    }
    expect((await outsider.api.call('get', `/approvals?q=${f.site.code}`)).body.items).toHaveLength(0);
    expect((await act(outsider, f.taskId, 'claim', t.version)).status).toBe(403);

    const claimed = await act(m1, f.taskId, 'claim', t.version);
    expect(claimed.status).toBe(200);
    expect(claimed.body.task.ball_in_court.claimed_by.id).toBe(m1.user.id);
    t = claimed.body.task;
    // gone from the other member's inbox, refused when acting, claim refused
    expect((await m2.api.call('get', `/approvals?q=${f.site.code}`)).body.items).toHaveLength(0);
    expect((await m1.api.call('get', `/approvals?q=${f.site.code}`)).body.items).toHaveLength(1);
    const second = await act(m2, f.taskId, 'claim', t.version);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('already_claimed');
    expect(second.body.claimed_by.id).toBe(m1.user.id);
    await m2.api.stepUp(m2.user.password);
    expect((await act(m2, f.taskId, 'approve', t.version)).status).toBe(409);
    // only the claimant releases
    expect((await act(m2, f.taskId, 'release', t.version)).status).toBe(403);
    const rel = await act(m1, f.taskId, 'release', t.version);
    expect(rel.status).toBe(200);
    expect(rel.body.task.ball_in_court.claimed_by).toBeUndefined();
    // now the other member acts directly (the first action claims implicitly and completes the level)
    const done = await act(m2, f.taskId, 'approve', rel.body.task.version);
    expect(done.status).toBe(200);
    expect(done.body.task.state).toBe('approved');
  });

  it('two members claiming at the same moment: one wins, the other gets a conflict that names the claimant', async () => {
    const m1 = await actor(app, db, { level: 'approve' });
    const m2 = await actor(app, db, { level: 'approve' });
    const group = await groupWith(db, [m1.user.id, m2.user.id]);
    const f = await flow('A1', { entry: [m1], review: [m1], approve: [m1] }, 'in_approval');
    await setCell(db, 'A1', REGION, 'approve', { group: [group] });
    const t = await get(m1, f.taskId);
    const [r1, r2] = await Promise.all([act(m1, f.taskId, 'claim', t.version), act(m2, f.taskId, 'claim', t.version)]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses[0]).toBe(200);
    expect([409, 412]).toContain(statuses[1]);
    const after = await get(m1, f.taskId);
    const winner = r1.status === 200 ? m1 : m2;
    expect(after.ball_in_court.claimed_by.id).toBe(winner.user.id);
    // a later claim with the fresh version names the claimant
    const loser = winner === m1 ? m2 : m1;
    const again = await act(loser, f.taskId, 'claim', after.version);
    expect(again.status).toBe(409);
    expect(again.body.claimed_by).toMatchObject({ id: winner.user.id, display_name: winner.user.name });
  });

  it('under "all members must approve" every member votes (a 3-level snapshot, middle level); one rejection rejects the task', async () => {
    const e = await actor(app, db, { level: 'entry' });
    const m1 = await actor(app, db, { level: 'review' });
    const m2 = await actor(app, db, { level: 'review' });
    const a = await actor(app, db, { level: 'approve' });
    const group = await groupWith(db, [m1.user.id, m2.user.id]);
    const f = await flow('A1', { entry: [e], review: [], approve: [a] }, 'in_review', '2026-01-05', 3);
    await setCell(db, 'A1', REGION, 'review', { group: [group] }, 'all_members');
    // the level was opened before the cell existed in this fixture: open the round with its voters the way the engine does
    await db.query(`INSERT INTO task_level_voters (task_id, level, round, user_id) VALUES ($1, 2, 1, $2), ($1, 2, 1, $3)`, [f.taskId, m1.user.id, m2.user.id]);

    let t = await get(m1, f.taskId);
    expect(t.ball_in_court).toMatchObject({ rule: 'all_members', votes_needed: 2, votes_done: 0 });
    expect(t.allowed_actions.map((x: { action: string }) => x.action)).not.toContain('claim');

    const v1 = await act(m1, f.taskId, 'review', t.version);
    expect(v1.status).toBe(200);
    expect(v1.body.votes_missing).toBe(1);
    expect(v1.body.task.state).toBe('in_review');
    expect(v1.body.task.ball_in_court.votes_done).toBe(1);
    // the same member cannot vote twice; the inbox of the first member no longer shows it
    expect((await act(m1, f.taskId, 'review', v1.body.task.version)).status).toBe(409);
    expect((await m1.api.call('get', `/approvals?q=${f.site.code}`)).body.items).toHaveLength(0);
    expect((await m2.api.call('get', `/approvals?q=${f.site.code}`)).body.items).toHaveLength(1);

    const v2 = await act(m2, f.taskId, 'review', v1.body.task.version);
    expect(v2.status).toBe(200);
    expect(v2.body.votes_missing).toBeUndefined();
    expect(v2.body.task.state).toBe('in_approval');

    // one rejection from a member rejects (new task)
    const g = await flow('A1', { entry: [e], review: [], approve: [a] }, 'in_review', '2026-01-05', 3);
    await setCell(db, 'A1', REGION, 'review', { group: [group] }, 'all_members');
    await db.query(`INSERT INTO task_level_voters (task_id, level, round, user_id) VALUES ($1, 2, 1, $2), ($1, 2, 1, $3)`, [g.taskId, m1.user.id, m2.user.id]);
    t = await get(m2, g.taskId);
    const rej = await act(m2, g.taskId, 'reject', t.version, { note: 'photos missing' });
    expect(rej.status).toBe(200);
    expect(rej.body.task.state).toBe('entry');
    expect(rej.body.task.last_return_note).toBe('photos missing');
  });
});

async function snagOn(site: { id: string }, scope: string, by: string, over: { status?: string; taskId?: string | null } = {}): Promise<string> {
  const st = await db.query(`INSERT INTO snag_types (code, name_en) VALUES ($1, 'Test snag') RETURNING id`, [`WFS${Date.now() % 100000}${Math.floor(Math.random() * 1e6)}`]);
  const sn = await db.query(
    `INSERT INTO snags (site_id, region_id, task_id, snag_type_id, scope, description, raised_by, status) VALUES ($1, $2, $3, $4, $5, 'crack', $6, $7::"SnagStatus") RETURNING id`,
    [site.id, REGION, over.taskId ?? null, st.rows[0].id, scope, by, over.status ?? 'open'],
  );
  return sn.rows[0].id as string;
}

describe('open snags and comments', () => {
  // Owner decision 2026-10-29 (Q25, E6): open snags of the task's own stream block CW PAC (B13), CW FAC (B15), TE PAC (D16), TE FAC (D18).
  const gated: [string, 'CW' | 'TE', 'CW' | 'TE'][] = [['B13', 'CW', 'TE'], ['B15', 'CW', 'TE'], ['D16', 'TE', 'CW'], ['D18', 'TE', 'CW']];
  for (const [code, own, other] of gated) {
    it(`${code}: open ${own} snags on the site block it (count in the 422 and the lock reason); ${other} snags, closed snags and other sites do not`, async () => {
      const a = await actor(app, db, { level: 'approve' });
      const f = await flow(code, { entry: [a], review: [a], approve: [a] }, 'in_approval');
      const otherSite = await makeSite(db, REGION);
      // none of these blocks: the other stream, closed, cancelled, and another site's snag
      await snagOn(f.site, other, a.user.id);
      await snagOn(f.site, own, a.user.id, { status: 'closed' });
      await snagOn(f.site, own, a.user.id, { status: 'cancelled' });
      await snagOn(otherSite, own, a.user.id);
      // two that block, neither linked to the task (a site-level snag counts)
      const s1 = await snagOn(f.site, own, a.user.id);
      const s2 = await snagOn(f.site, own, a.user.id, { status: 'fix_uploaded' });
      const t = await get(a, f.taskId);
      expect(t.lock_reasons).toEqual([expect.objectContaining({ kind: 'open_snags', ref_code: own, count: 2 })]);
      const blocked = await act(a, f.taskId, 'approve', t.version);
      expect(blocked.status).toBe(422);
      expect(blocked.body.code).toBe('open_snags');
      expect(blocked.body.count).toBe(2);
      expect(blocked.body.scope).toBe(own);
      await db.query(`UPDATE snags SET status = 'closed' WHERE id = $1`, [s1]);
      expect((await act(a, f.taskId, 'approve', t.version)).status).toBe(422); // one still open
      await db.query(`UPDATE snags SET status = 'closed' WHERE id = $1`, [s2]);
      expect((await get(a, f.taskId)).lock_reasons).toEqual([]);
      expect((await act(a, f.taskId, 'approve', t.version)).status).toBe(200);
    });

    it(`${code}: an open ${own} snag also blocks the submission, and a non-holder is refused with 403 before the snag count`, async () => {
      const e = await actor(app, db, { level: 'entry' });
      const outsider = await actor(app, db, { level: 'entry' });
      const f = await flow(code, { entry: [e], review: [e], approve: [e] }, 'entry');
      await snagOn(f.site, own, e.user.id);
      const t = await get(e, f.taskId);
      const blocked = await act(e, f.taskId, 'submit', t.version);
      expect(blocked.status).toBe(422);
      expect(blocked.body.code).toBe('open_snags');
      expect(blocked.body.count).toBe(1);
      const denied = await act(outsider, f.taskId, 'submit', t.version);
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe('not_eligible_holder');
    });
  }

  it('a CW snag blocks CW PAC but not TE PAC on the same site, and a TE snag blocks TE PAC but not CW PAC', async () => {
    const a = await actor(app, db, { level: 'approve' });
    const cwFirst = await flow('B13', { entry: [a], review: [a], approve: [a] }, 'in_approval');
    const te = await makeTask(db, cwFirst.site, 'D16', 'in_approval', { level: 3 });
    await setCell(db, 'D16', REGION, 'entry', { user: [a.user.id] });
    await setCell(db, 'D16', REGION, 'review', { user: [a.user.id] });
    await setCell(db, 'D16', REGION, 'approve', { user: [a.user.id] });
    await snagOn(cwFirst.site, 'CW', a.user.id);
    expect((await act(a, cwFirst.taskId, 'approve', (await get(a, cwFirst.taskId)).version)).body.code).toBe('open_snags');
    const teDone = await act(a, te, 'approve', (await get(a, te)).version);
    expect(teDone.status).toBe(200);
    expect(teDone.body.task.state).toBe('approved');

    const b = await actor(app, db, { level: 'approve' });
    const teFirst = await flow('D16', { entry: [b], review: [b], approve: [b] }, 'in_approval');
    const cw = await makeTask(db, teFirst.site, 'B13', 'in_approval', { level: 3 });
    await setCell(db, 'B13', REGION, 'entry', { user: [b.user.id] });
    await setCell(db, 'B13', REGION, 'review', { user: [b.user.id] });
    await setCell(db, 'B13', REGION, 'approve', { user: [b.user.id] });
    await snagOn(teFirst.site, 'TE', b.user.id);
    expect((await act(b, teFirst.taskId, 'approve', (await get(b, teFirst.taskId)).version)).body.code).toBe('open_snags');
    expect((await act(b, cw, 'approve', (await get(b, cw)).version)).status).toBe(200);
  });

  it('the old rule is gone: a snag linked by task_id does not block a task that is not a PAC or FAC', async () => {
    const a = await actor(app, db, { level: 'approve' });
    const f = await flow('A1', { entry: [a], review: [a], approve: [a] }, 'in_approval');
    await snagOn(f.site, 'CW', a.user.id, { taskId: f.taskId });
    const t = await get(a, f.taskId);
    expect(t.lock_reasons).toEqual([]);
    expect((await act(a, f.taskId, 'approve', t.version)).status).toBe(200);
  });

  it('a snag type that does not block preliminary acceptance is ignored', async () => {
    const a = await actor(app, db, { level: 'approve' });
    const f = await flow('B13', { entry: [a], review: [a], approve: [a] }, 'in_approval');
    const sid = await snagOn(f.site, 'CW', a.user.id);
    await db.query(`UPDATE snag_types SET blocks_preliminary_acceptance = false WHERE id = (SELECT snag_type_id FROM snags WHERE id = $1)`, [sid]);
    expect((await act(a, f.taskId, 'approve', (await get(a, f.taskId)).version)).status).toBe(200);
  });

  it('comments: add with a mention, list oldest first, and refuse outsiders', async () => {
    const e = await actor(app, db, { level: 'entry' });
    const peer = await actor(app, db, { level: 'view' });
    const elsewhere = await actor(app, db, { level: 'entry', regions: [2] });
    const viewOnly = await actor(app, db, { level: 'view', grants: [['sites', 'view']] });
    const f = await flow('A1', { entry: [e], review: [e], approve: [e] });
    const c1 = await e.api.call('post', `/tasks/${f.taskId}/comments`, { body: 'first', mention_user_ids: [peer.user.id, elsewhere.user.id] });
    expect(c1.status).toBe(201);
    expect(c1.body.author.id).toBe(e.user.id);
    // a person outside the task's region is not mentioned and does not get the comment text in a notification
    expect(c1.body.mentions.map((m: { id: string }) => m.id)).toEqual([peer.user.id]);
    const leaked = await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND task_id = $2`, [elsewhere.user.id, f.taskId]);
    expect(leaked.rows[0].n).toBe(0);
    await viewOnly.api.call('post', `/tasks/${f.taskId}/comments`, { body: 'second' });
    const list = await peer.api.call('get', `/tasks/${f.taskId}/comments`);
    expect(list.body.items.map((c: { body: string }) => c.body)).toEqual(['first', 'second']);
    const notif = await db.query(`SELECT kind FROM notifications WHERE user_id = $1 AND task_id = $2`, [peer.user.id, f.taskId]);
    expect(notif.rows.map((n) => n.kind)).toContain('mention');
    expect((await e.api.call('post', `/tasks/${f.taskId}/comments`, { body: '' })).status).toBe(422);
    expect((await elsewhere.api.call('get', `/tasks/${f.taskId}/comments`)).status).toBe(404);
    expect((await elsewhere.api.call('post', `/tasks/${f.taskId}/comments`, { body: 'x' })).status).toBe(404);
    const page = await e.api.call('get', `/tasks/${f.taskId}/comments?limit=1`);
    expect(page.body.items).toHaveLength(1);
    expect(page.body.page.next_cursor).toBeTruthy();
    const page2 = await e.api.call('get', `/tasks/${f.taskId}/comments?limit=1&cursor=${page.body.page.next_cursor}`);
    expect(page2.body.items[0].body).toBe('second');
  });
});

describe('the database is the only writer', () => {
  it('the application role cannot write the workflow tables directly', async () => {
    const { Client } = await import('pg');
    const c = new Client({ connectionString: process.env.TEST_DATABASE_URL });
    await c.connect();
    try {
      const e = await actor(app, db, { level: 'entry' });
      const f = await flow('A1', { entry: [e], review: [e], approve: [e] });
      await c.query("SELECT set_config('app.region_ids', '*', false)");
      await expect(c.query(`UPDATE task_instances SET state = 'approved' WHERE id = $1`, [f.taskId])).rejects.toThrow(/permission denied|only through wf_/);
      await expect(c.query(`INSERT INTO workflow_steps (task_id, level, action) VALUES ($1, 1, 'submit')`, [f.taskId])).rejects.toThrow(/permission denied|only through wf_/);
      await expect(c.query(`INSERT INTO comments (task_id, region_id, author_id, body) VALUES ($1, $2, $3, 'x')`, [f.taskId, REGION, e.user.id])).rejects.toThrow(/permission denied|only through wf_/);
      await expect(c.query(`DELETE FROM task_level_actors WHERE task_id = $1`, [f.taskId])).rejects.toThrow(/permission denied/);
      // an engine function called without a signed-in actor does nothing
      await c.query("SELECT set_config('app.user_id', '', false)");
      await expect(c.query(`SELECT wf_start($1, 1, NULL)`, [f.taskId])).rejects.toThrow(/no signed-in actor/);
    } finally {
      await c.end();
    }
  });
});

describe('a role in a cell resolves through assignment rows (MX-02b)', () => {
  it('a person holds the review level of a role cell only with an assignment of review level or higher, in the task region', async () => {
    const e = await actor(app, db, { level: 'entry' });
    const a = await actor(app, db, { level: 'approve', stepUp: false });
    const reviewer = await actor(app, db, { level: 'review' });
    // one role, named in the review cell; the three people below hold it at different levels and regions
    const roleId = reviewer.roleId;
    const entryOnly = await actor(app, db, { level: 'entry' });
    await addAssignment(db, entryOnly.user.id, { roleId, level: 'entry' });
    const elsewhere = await actor(app, db, { level: 'entry' });
    await addAssignment(db, elsewhere.user.id, { roleId, level: 'review', regions: [1] });
    const f = await flow('A1', { entry: [e], review: [], approve: [a] }, 'in_review', '2026-01-05', 3);
    await setCell(db, 'A1', REGION, 'review', { role: [roleId] });
    const t = await get(reviewer, f.taskId);
    expect(t.state).toBe('in_review');
    expect(t.ball_in_court).toMatchObject({ level_kind: 'review' });
    // entry rights only: not a reviewer. A review assignment in another region does not count either.
    expect((await act(entryOnly, f.taskId, 'review', t.version)).status).toBe(403);
    expect((await act(elsewhere, f.taskId, 'review', t.version)).status).toBeGreaterThanOrEqual(403);
    expect((await get(reviewer, f.taskId)).state).toBe('in_review');
    const done = await act(reviewer, f.taskId, 'review', t.version);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.task.state).toBe('in_approval');
  });
});
