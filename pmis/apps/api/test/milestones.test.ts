import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API, startApp, superDb } from './helpers';
import { G, GECOL, approveAll, createRec, team, type Team } from './reg-helpers';
import { actor, makeSite, makeTask, type Actor, type Site } from './wf-helpers';

/**
 * FT-12 (0.15.4255, migration 4255): a user-defined milestone flag on any task instance or register record, with the
 * rollup GET /milestones outside the site workflow. Not the computed site-workflow milestones MS1–MS10, not the workflow
 * milestone task (task_definitions.is_milestone_task), and not the milestone weight of open PR #2100 (D53b).
 * Region 6 (GM) for sites and tasks, the GECOL register in region 6. Every test builds its own users.
 */
const REGION = 6;
const PREFIX = `MS${randomBytes(3).toString('hex').toUpperCase()}`;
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

const editor = () =>
  actor(app, db, { level: 'entry', grants: [...G('sites', 'view', 'edit')], regions: [REGION], modules: null });
const viewer = () =>
  actor(app, db, { level: 'view', grants: [...G('sites', 'view')], regions: [REGION], modules: null });
const outsider = () =>
  actor(app, db, { level: 'view', grants: [...G('sites', 'view')], regions: [7], modules: null });

const taskVersion = async (id: string) =>
  (await db.query('SELECT version FROM task_instances WHERE id = $1', [id])).rows[0].version as number;
const rollup = async (a: Actor) =>
  (await a.api.call('get', '/milestones', {})).body.items as { kind: string; id: string; date: string | null }[];

describe('FT-12 milestones: who may call them', () => {
  it('answers 401 to every milestone endpoint without a session', async () => {
    const id = '00000000-0000-4000-8000-000000000001';
    for (const [m, p] of [['get', '/milestones'], ['patch', `/tasks/${id}/milestone`], ['patch', `/registers/gecol/records/${id}/milestone`]] as const) {
      expect((await request(app.getHttpServer())[m](`${API}${p}`).send(m === 'patch' ? { is_milestone: true } : undefined)).status, `${m} ${p}`).toBe(401);
    }
  });

  it('a malformed flag is 422', async () => {
    const ed = await editor();
    const site = await makeSite(db, REGION, { prefix: PREFIX });
    const taskId = await makeTask(db, site, 'B10', 'open');
    for (const body of [{}, { is_milestone: 'yes' }, { is_milestone: true, extra: 1 }] as const) {
      expect((await ed.api.call('patch', `/tasks/${taskId}/milestone`, body)).status, JSON.stringify(body)).toBe(422);
    }
  });
});

describe('FT-12 milestones: the flag on a task', () => {
  it('marks and unmarks, shows in the rollup with the due date, and does not bump the version', async () => {
    const ed = await editor();
    const site: Site = await makeSite(db, REGION, { prefix: PREFIX });
    const taskId = await makeTask(db, site, 'B10', 'open', { dueDate: '2026-12-20' });
    const before = await taskVersion(taskId);
    const set = await ed.api.call('patch', `/tasks/${taskId}/milestone`, { is_milestone: true });
    expect(set.status).toBe(200);
    expect(set.body).toEqual({ task_id: taskId, is_milestone: true });
    expect(await taskVersion(taskId)).toBe(before);
    const rows = await rollup(ed);
    const row = rows.find((r) => r.id === taskId);
    expect(row?.kind).toBe('task');
    expect(row?.date).toBe('2026-12-20');
    const audit = await db.query(`SELECT before, after FROM audit_log WHERE action = 'task_milestone_set' AND entity_id = $1`, [taskId]);
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].after).toEqual({ is_milestone: true });
    const unset = await ed.api.call('patch', `/tasks/${taskId}/milestone`, { is_milestone: false });
    expect(unset.status).toBe(200);
    expect((await rollup(ed)).some((r) => r.id === taskId)).toBe(false);
  });

  it('a reader without the edit right is 403, a task outside the read scope is 404', async () => {
    const ed = await editor();
    const vw = await viewer();
    const out = await outsider();
    const site: Site = await makeSite(db, REGION, { prefix: PREFIX });
    const taskId = await makeTask(db, site, 'B10', 'open');
    expect((await vw.api.call('patch', `/tasks/${taskId}/milestone`, { is_milestone: true })).status).toBe(403);
    expect((await out.api.call('patch', `/tasks/${taskId}/milestone`, { is_milestone: true })).status).toBe(404);
    await ed.api.call('patch', `/tasks/${taskId}/milestone`, { is_milestone: true });
    expect((await rollup(out)).some((r) => r.id === taskId)).toBe(false);
    expect((await rollup(vw)).some((r) => r.id === taskId)).toBe(true);
  });
});

describe('FT-12 milestones: the flag on a register record', () => {
  it('marks, shows in the rollup with no date, and survives a new version', async () => {
    const t: Team = await team(app, db, 'gecol', 'gecol', REGION);
    const rec = await createRec(t, GECOL);
    const set = await t.entry.api.call('patch', `/registers/gecol/records/${rec.id}/milestone`, { is_milestone: true });
    expect(set.status).toBe(200);
    expect(set.body.entity_id).toBe(rec.entity_id);
    const rows = await rollup(t.entry);
    const row = rows.find((r) => r.id === rec.id);
    expect(row?.kind).toBe('record');
    expect(row?.date).toBeNull();
    const got = await t.entry.api.call('get', `/registers/gecol/records/${rec.id}`, {});
    expect(got.body.is_milestone).toBe(true);
    expect(got.body.can_mark_milestone).toBe(true);
    // A new version of a flagged record keeps the flag (migration 4255 carries it in reg_new_version).
    const approved = await approveAll(t, rec.id, rec.version);
    const nv = await t.entry.api.call('post', `/registers/gecol/records/${approved.id}/versions`, undefined, { 'If-Match': `"${approved.version}"` });
    expect(nv.status).toBe(201);
    const next = await t.entry.api.call('get', `/registers/gecol/records/${nv.body.id}`, {});
    expect(next.body.is_milestone).toBe(true);
  });

  it('a reader without the edit right is 403', async () => {
    const t: Team = await team(app, db, 'gecol', 'gecol', REGION);
    const rec = await createRec(t, GECOL);
    expect((await t.review.api.call('patch', `/registers/gecol/records/${rec.id}/milestone`, { is_milestone: true })).status).toBe(403);
  });
});
