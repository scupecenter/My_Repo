import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OPS_LIMIT_DEFAULTS } from '../src/common/ops-limits';
import { makeUser, startApp, superDb } from './helpers';
import { Actor, makeSite, plainAdmin, taskDef } from './wf-helpers';

/**
 * AU-09 (migration 5087): when an account becomes disabled, the open tasks it had claimed return to the group, with an audit row per task. Done tasks and
 * other people's claims stay. A suspended account keeps its claims. The limit users.return_claims_on_deactivation = 0 turns it off. Synthetic data only.
 */
const REGION = 3;
const PREFIX = `RCD${randomBytes(3).toString('hex').toUpperCase()}`;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = '{}'::jsonb, updated_at = now() WHERE key = 'ops.limits'`);
  await db.end();
  await app.close();
});

async function task(state: string, pinned: string | null): Promise<string> {
  const s = await makeSite(db, REGION, { prefix: PREFIX });
  const td = await taskDef(db, 'D2');
  const r = await db.query(
    `INSERT INTO task_instances (site_id, region_id, task_def_id, state, current_level, levels_required, ball_in_court_user_id, sla_start_date, level_opened_at, level_round, updated_at)
     VALUES ($1, $2, $3, $4::"TaskState", 1, 2, $5, cal_today() - 6, now(), 1, now()) RETURNING id`,
    [s.id, s.region, td.id, state, pinned],
  );
  return r.rows[0].id as string;
}
const pin = async (id: string): Promise<{ pin: string | null; version: number }> => {
  const r = await db.query('SELECT ball_in_court_user_id AS pin, version FROM task_instances WHERE id = $1', [id]);
  return r.rows[0] as { pin: string | null; version: number };
};
const audits = async (id: string): Promise<any[]> =>
  (await db.query(`SELECT "before", "after", reason FROM audit_log WHERE action = 'task_claim_returned' AND entity_id = $1`, [id])).rows;

describe('return claims on deactivation', () => {
  it('the SQL catalogue default equals the code default', async () => {
    const r = await db.query(`SELECT (e->>'default')::int AS d FROM jsonb_array_elements(ops_limits_catalogue()) e WHERE e->>'key' = 'users.return_claims_on_deactivation'`);
    expect(r.rows[0].d).toBe(1);
    expect(OPS_LIMIT_DEFAULTS['users.return_claims_on_deactivation']).toBe(1);
  });

  it('releases open claims, audits each, and leaves done tasks and other people alone', async () => {
    const a = await makeUser(db, { status: 'active' });
    const b = await makeUser(db, { status: 'active' });
    const t1 = await task('entry', a.id);
    const t2 = await task('in_approval', a.id);
    const done = await task('approved', a.id);
    const theirs = await task('entry', b.id);
    const v1 = (await pin(t1)).version;
    await db.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [a.id]);
    expect((await pin(t1)).pin).toBeNull();
    expect((await pin(t1)).version).toBe(v1 + 1);
    expect((await pin(t2)).pin).toBeNull();
    expect((await pin(done)).pin).toBe(a.id);
    expect((await pin(theirs)).pin).toBe(b.id);
    const au = await audits(t1);
    expect(au).toHaveLength(1);
    expect(au[0].before.ball_in_court_user_id).toBe(a.id);
    expect(au[0].after.ball_in_court_user_id).toBeNull();
    expect(au[0].reason).toBe('holder deactivated');
    expect(await audits(done)).toHaveLength(0);
    const sum = await db.query(`SELECT "after" FROM audit_log WHERE action = 'user_claims_returned' AND entity_id = $1`, [a.id]);
    expect(sum.rows[0].after.tasks_returned).toBe(2);
  });

  it('through the API (idm_set_user_status) too, and a second disable changes nothing', async () => {
    const a = await makeUser(db, { status: 'active' });
    const t = await task('entry', a.id);
    const got = await admin.api.call('get', `/users/${a.id}`);
    const res = await admin.api.call('patch', `/users/${a.id}`, { status: 'disabled', reason: 'test' }, { 'If-Match': String(got.headers.etag) });
    expect(res.status).toBe(200);
    expect((await pin(t)).pin).toBeNull();
    const t2 = await task('entry', a.id);
    await db.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [a.id]);
    expect((await pin(t2)).pin).toBe(a.id);
  });

  it('a suspended account keeps its claims', async () => {
    const a = await makeUser(db, { status: 'active' });
    const t = await task('entry', a.id);
    await db.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [a.id]);
    expect((await pin(t)).pin).toBe(a.id);
  });

  it('with the limit at 0 nothing moves', async () => {
    await db.query(`UPDATE settings SET value = '{"users.return_claims_on_deactivation": 0}'::jsonb, updated_at = now() WHERE key = 'ops.limits'`);
    try {
      const a = await makeUser(db, { status: 'active' });
      const t = await task('entry', a.id);
      await db.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [a.id]);
      expect((await pin(t)).pin).toBe(a.id);
      expect(await audits(t)).toHaveLength(0);
    } finally {
      await db.query(`UPDATE settings SET value = '{}'::jsonb, updated_at = now() WHERE key = 'ops.limits'`);
    }
  });
});
