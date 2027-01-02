import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { Actor, actor, makeSite, makeTask, setCell } from './wf-helpers';

/**
 * GAP2-06 (migration 9124): an active approval quorum policy decides the approve level of a task.
 * Off, or with no matching policy, the level is decided as before. Region 6.
 * The policy matches only tasks whose value q_amt is at least 777000, so no other suite meets it.
 */
const REGION = 6;
const PREFIX = `QRM${randomBytes(3).toString('hex').toUpperCase()}`;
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

const act = (a: Actor, id: string, verb: string, version: number | string, body: unknown = {}) =>
  a.api.call('post', `/tasks/${id}/${verb}`, body, { 'If-Match': `"${version}"` });
const ver = async (a: Actor, id: string): Promise<number> => (await a.api.call('get', `/tasks/${id}`)).body.version as number;
const state = async (id: string): Promise<string> => (await db.query('SELECT state FROM task_instances WHERE id = $1', [id])).rows[0].state as string;
const votes = async (id: string, decision: string): Promise<number> =>
  (await db.query(`SELECT count(*)::int AS n FROM approval_quorum_votes WHERE subject_type = 'workflow_task' AND subject_id = $1 AND decision = $2`, [id, decision])).rows[0].n as number;

describe('approval quorum decides the approve level of a task', () => {
  it('2 of 2 approve, 2 rejects return the task, and a task outside the policy keeps one approver', async () => {
    const admin = await makeAdmin(db);
    const adminApi = await loggedIn(app, admin);
    const g = await adminApi.call('get', '/settings/advanced-ops');
    const before = g.body.config;
    const put = await adminApi.call('put', '/settings/advanced-ops',
      { reason: 'quorum hook test on', config: { ...before, approval_quorum: { enabled: true, require_reason: true } } },
      { 'If-Match': `"${g.body.version}"` });
    expect(put.status).toBe(200);
    let policyId: string | undefined;
    try {
      const a1 = await actor(app, db, { level: 'approve' });
      const a2 = await actor(app, db, { level: 'approve' });
      const site = await makeSite(db, REGION, { prefix: PREFIX });
      const site2 = await makeSite(db, REGION, { prefix: PREFIX });
      const site3 = await makeSite(db, REGION, { prefix: PREFIX });
      await setCell(db, 'A1', REGION, 'approve', { user: [a1.user.id, a2.user.id] });
      const pol = await adminApi.call('post', '/approval-quorum/policies', {
        area: 'workflow_task', register_key: 'A1', name_en: 'Quorum hook test', name_ar: 'اختبار نصاب',
        quorum_n: 2, quorum_m: 2, reject_n: 2, value_field: 'q_amt', value_min: 777000,
        eligible_user_ids: [a1.user.id, a2.user.id],
      });
      expect(pol.status).toBe(200);
      policyId = pol.body.id as string;

      // approve: the first vote does not complete the task, the second does
      const t1 = await makeTask(db, site, 'A1', 'in_approval', { level: 2, levels: 2 });
      await db.query('UPDATE task_instances SET values = $2::jsonb WHERE id = $1', [t1, JSON.stringify({ q_amt: 800000 })]);
      const r1 = await act(a1, t1, 'approve', await ver(a1, t1), { note: 'first approver ok' });
      expect(r1.status).toBe(200);
      expect(await state(t1)).toBe('in_approval');
      expect(await votes(t1, 'approve')).toBe(1);
      const again = await act(a1, t1, 'approve', await ver(a1, t1), { note: 'second try' });
      expect(again.status).toBeGreaterThanOrEqual(400);
      expect(await state(t1)).toBe('in_approval');
      const r2 = await act(a2, t1, 'approve', await ver(a2, t1), { note: 'second approver ok' });
      expect(r2.status).toBe(200);
      expect(await state(t1)).toBe('approved');
      expect(await votes(t1, 'approve')).toBe(2);

      // reject: one reject keeps the task, the second returns it
      const t2 = await makeTask(db, site2, 'A1', 'in_approval', { level: 2, levels: 2 });
      await db.query('UPDATE task_instances SET values = $2::jsonb WHERE id = $1', [t2, JSON.stringify({ q_amt: 900000 })]);
      expect((await act(a1, t2, 'reject', await ver(a1, t2), { note: 'first reject' })).status).toBe(200);
      expect(await state(t2)).toBe('in_approval');
      expect((await act(a2, t2, 'reject', await ver(a2, t2), { note: 'second reject' })).status).toBe(200);
      expect(await state(t2)).not.toBe('in_approval');
      expect(await votes(t2, 'reject')).toBe(2);

      // a task outside the value band: one approver, as before
      const t3 = await makeTask(db, site3, 'A1', 'in_approval', { level: 2, levels: 2 });
      await db.query('UPDATE task_instances SET values = $2::jsonb WHERE id = $1', [t3, JSON.stringify({ q_amt: 10 })]);
      expect((await act(a1, t3, 'approve', await ver(a1, t3))).status).toBe(200);
      expect(await state(t3)).toBe('approved');
      expect(await votes(t3, 'approve')).toBe(0);
    } finally {
      if (policyId) await adminApi.call('post', '/approval-quorum/policies', {
        id: policyId, area: 'workflow_task', register_key: 'A1', name_en: 'Quorum hook test', name_ar: 'اختبار نصاب',
        quorum_n: 2, quorum_m: 2, reject_n: 2, value_field: 'q_amt', value_min: 777000, is_active: false,
        eligible_user_ids: [admin.id],
      });
      const cur = await adminApi.call('get', '/settings/advanced-ops');
      await adminApi.call('put', '/settings/advanced-ops', { reason: 'quorum hook test off', config: before },
        { 'If-Match': `"${cur.body.version}"` });
    }
  });
});
