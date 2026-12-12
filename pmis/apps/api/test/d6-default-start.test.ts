import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, actor, makeSite, makeTask, setCell } from './wf-helpers';

/**
 * WF-03 (migration 2932): starting a task without a date defaults the actual start to today; for D6 it is the TE MOS date (the actual date of the D5 task of the site).
 * Without a D5 date D6 falls back to today, a date sent by the caller wins, and another task is not affected.
 */
let app: NestExpressApplication;
let db: PgClient;
const R = 7;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

async function start(e: Actor, id: string, body: Record<string, unknown> = {}) {
  const v = (await db.query('SELECT version FROM task_instances WHERE id = $1', [id])).rows[0].version as number;
  const r = await e.api.call('post', `/tasks/${id}/start`, body, { 'If-Match': `"${v}"` });
  expect(r.status).toBe(200);
  return (await db.query(`SELECT actual_start::text AS d, (SELECT cal_today()::text) AS today FROM task_instances WHERE id = $1`, [id])).rows[0] as { d: string; today: string };
}
async function fixture(code: string, d5: string | null) {
  const e = await actor(app, db, { level: 'entry', regions: [R] });
  const site = await makeSite(db, R, { prefix: 'D6' });
  if (d5) await makeTask(db, site, 'D5', 'approved', { level: 3, actualDate: d5 });
  const id = await makeTask(db, site, code, 'open');
  await setCell(db, code, R, 'entry', { user: [e.user.id] });
  return { e, id };
}

describe('WF-03: default start date', () => {
  it('D6 defaults to the TE MOS date', async () => {
    const f = await fixture('D6', '2026-01-05');
    expect((await start(f.e, f.id)).d).toBe('2026-01-05');
  });
  it('D6 without a TE MOS date, and another task, default to today', async () => {
    const f = await fixture('D6', null);
    const r = await start(f.e, f.id);
    expect(r.d).toBe(r.today);
    const g = await fixture('D5', '2026-01-05');
    const r2 = await start(g.e, g.id);
    expect(r2.d).toBe(r2.today);
  });
  it('a locked task on a site with workflow locks off still starts without a date (migration 0085 kept), D6 on the TE MOS date', async () => {
    const f = await fixture('D6', '2026-01-05');
    const site = (await db.query('SELECT site_id FROM task_instances WHERE id = $1', [f.id])).rows[0].site_id as string;
    await db.query('UPDATE sites SET workflow_locks = false WHERE id = $1', [site]);
    await db.query(`UPDATE task_instances SET state = 'locked', current_level = 0 WHERE id = $1`, [f.id]);
    expect((await start(f.e, f.id)).d).toBe('2026-01-05');
  });
  it('a date sent by the caller wins over the TE MOS date', async () => {
    const f = await fixture('D6', '2026-01-05');
    expect((await start(f.e, f.id, { actual_start: '2026-01-07' })).d).toBe('2026-01-07');
  });
});
