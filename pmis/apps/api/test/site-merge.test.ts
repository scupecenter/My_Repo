import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/** Contract 0.15.803 (migration 0821, extra item 6): merge a duplicate site into the site that stays. Own sites and own records only. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let adminId: string;
const R = 5;
const made: string[] = [];
beforeAll(async () => {
  app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db);
  adminId = (await db.query('SELECT id FROM users ORDER BY id LIMIT 1')).rows[0].id as string;
});
afterAll(async () => {
  if (made.length) await db.query('DELETE FROM register_records WHERE id = ANY($1::uuid[])', [made]);
  await db.end();
  await app.close();
});

const rec = async (siteId: string) => {
  const r = await db.query(
    `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
     VALUES (gen_random_uuid(), 'risks', $1, $2, false, true, 'approved', 1, 3, 0, $3, '{"title":"merge test"}'::jsonb) RETURNING id`, [siteId, R, adminId]);
  made.push(r.rows[0].id as string);
  return r.rows[0].id as string;
};

describe('site merge', () => {
  it('previews, refuses wrong pairs, merges, hides the duplicate and audits the counts', async () => {
    const keep = await makeSite(db, R, { prefix: 'SMK' });
    const dup = await makeSite(db, R, { prefix: 'SMD' });
    const other = await makeSite(db, 6, { prefix: 'SMO' });
    const id = await rec(dup.id);
    const tasksBefore = (await db.query('SELECT count(*)::int AS n FROM task_instances WHERE site_id = $1', [dup.id])).rows[0].n;

    const pv = await admin.api.call('get', `/settings/site-merge/preview?keep=${keep.id}&duplicate=${dup.id}`);
    expect(pv.status).toBe(200);
    expect(pv.body.ok).toBe(true);
    expect((pv.body.moves as { table: string; rows: number }[]).find((m) => m.table === 'register_records')?.rows).toBe(1);

    const bad = (k: string, d: string, reason = 'Check refusal') => admin.api.call('post', '/settings/site-merge', { keep: k, duplicate: d, reason });
    expect((await bad(keep.id, keep.id)).status).toBe(422);
    expect((await bad(keep.id, other.id)).status).toBe(422);
    expect((await bad(keep.id, dup.id, '')).status).toBe(422);

    const res = await admin.api.call('post', '/settings/site-merge', { keep: keep.id, duplicate: dup.id, reason: 'Created twice by the import' });
    expect(res.status).toBe(200);
    expect((await db.query('SELECT site_id FROM register_records WHERE id = $1', [id])).rows[0].site_id).toBe(keep.id);
    const d = (await db.query('SELECT is_active, merged_into_site_id FROM sites WHERE id = $1', [dup.id])).rows[0];
    expect(d.is_active).toBe(false);
    expect(d.merged_into_site_id).toBe(keep.id);
    expect((await db.query('SELECT count(*)::int AS n FROM task_instances WHERE site_id = $1', [dup.id])).rows[0].n).toBe(tasksBefore);
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'site_merge' AND entity_id = $1`, [dup.id])).rows[0].n).toBe(1);
    expect((await bad(keep.id, dup.id)).status).toBe(422);
  });

  it('a user without the Settings right can neither preview nor merge', async () => {
    const eng: Actor = await actor(app, db);
    expect((await eng.api.call('post', '/settings/site-merge', { keep: '00000000-0000-4000-8000-000000000001', duplicate: '00000000-0000-4000-8000-000000000002', reason: 'No right' })).status).toBe(403);
    expect((await eng.api.call('get', '/settings/site-merge/preview?keep=00000000-0000-4000-8000-000000000001&duplicate=00000000-0000-4000-8000-000000000002')).status).toBe(403);
  });
});
