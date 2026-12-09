import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { PROC, recPath, team as regTeam, type Team } from './reg-helpers';
import { Actor, actor } from './wf-helpers';

/** SUP-51: register create and site-draft decide take Idempotency-Key; a replay returns the first answer and does the work once. */
let app: NestExpressApplication;
let db: PgClient;
let t: Team;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  t = await regTeam(app, db, 'procurement', 'procurement', 7);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('Idempotency-Key on register create', () => {
  it('replay with the same key returns the first record and creates one; same key with another body is 422', async () => {
    const key = `reg-${randomBytes(6).toString('hex')}`;
    const body = { site_id: t.site.id, data: { ...PROC, pr_no: `PR-${key}` } };
    const a = await t.entry.api.call('post', recPath('procurement'), body, { 'Idempotency-Key': key });
    expect(a.status).toBe(201);
    const b = await t.entry.api.call('post', recPath('procurement'), body, { 'Idempotency-Key': key });
    expect(b.status).toBe(201);
    expect(b.body.id).toBe(a.body.id);
    const n = await db.query(`SELECT count(*)::int AS n FROM register_records WHERE register_key = 'procurement' AND data ->> 'pr_no' = $1`, [`PR-${key}`]);
    expect(n.rows[0].n).toBe(1);
    const other = await t.entry.api.call('post', recPath('procurement'), { ...body, data: { ...body.data, pr_no: 'PR-other' } }, { 'Idempotency-Key': key });
    expect(other.status).toBe(422);
  });
});

describe('Idempotency-Key on site-draft decide', () => {
  const SR = 3; // no other suite sets site_creation matrix cells in region 3
  let l1: Actor;
  let l2: Actor;
  beforeAll(async () => {
    l1 = await actor(app, db, { level: 'entry', regions: [SR], grants: [['sites', 'view'], ['sites', 'create']] });
    l2 = await actor(app, db, { level: 'approve', regions: [SR], grants: [['sites', 'view'], ['sites', 'approve']] });
    for (const [level, uid] of [[1, l1.user.id], [3, l2.user.id]] as [number, string][]) {
      await db.query('DELETE FROM matrix_cells WHERE register_key = $1 AND level = $2 AND region_id = $3', ['site_creation', level, SR]);
      const c = await db.query(`INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ('site_creation', $1, 'any_one', $2, false, now()) RETURNING id`, [level, SR]);
      await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user', $2)`, [c.rows[0].id, uid]);
    }
  });
  it('replay with the same key returns the first answer and decides once; same key with another action is 422', async () => {
    const key = `draft-${randomBytes(6).toString('hex')}`;
    const body = { site_code: `SD${randomBytes(2).toString('hex').toUpperCase()}01`, region_id: SR, name: 'Idem Draft', name_ar: 'مسودة تجريبية', delivery_scenario: 'new_build', latitude: 32.5, longitude: 13.2 };
    const c = await l1.api.call('post', '/sites', body);
    expect(c.status).toBe(201);
    const s = await l1.api.call('post', `/site-drafts/${c.body.id}/submit`, undefined, { 'If-Match': String(c.headers.etag) });
    expect(s.status).toBe(200);
    const a = await l2.api.call('post', `/site-drafts/${c.body.id}/decide`, { action: 'approve' }, { 'If-Match': String(s.headers.etag), 'Idempotency-Key': key });
    expect(a.status).toBe(200);
    const b = await l2.api.call('post', `/site-drafts/${c.body.id}/decide`, { action: 'approve' }, { 'If-Match': String(s.headers.etag), 'Idempotency-Key': key });
    expect(b.status).toBe(200);
    expect(b.body).toEqual(a.body);
    const n = await db.query('SELECT count(*)::int AS n FROM sites WHERE site_code = $1', [body.site_code]);
    expect(n.rows[0].n).toBe(1);
    const other = await l2.api.call('post', `/site-drafts/${c.body.id}/decide`, { action: 'reject', note: 'changed' }, { 'If-Match': String(s.headers.etag), 'Idempotency-Key': key });
    expect(other.status).toBe(422);
  });
});
