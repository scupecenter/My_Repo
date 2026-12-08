import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

/** Contract 0.15.823 (migration 0823, extra item 6): merge a duplicate site into the site that stays. Own sites and own records only. */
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

  it('moves tasks too: the row with progress wins a clash, a swap leaves the losing row on the hidden duplicate, both-progress needs the admin', async () => {
    const codes = (await db.query(`SELECT td.code FROM task_definitions td JOIN workflow_definitions w ON w.id = td.workflow_id AND w.version = 1 ORDER BY td.sort_order LIMIT 4`)).rows.map((r) => r.code as string);
    const [a, b, c, d] = codes as [string, string, string, string];
    const keep = await makeSite(db, R, { prefix: 'SMK' });
    const dup = await makeSite(db, R, { prefix: 'SMD' });
    const today = new Date().toISOString().slice(0, 10);
    const kA = await makeTask(db, keep, a, 'approved', { actualDate: today });
    const dA = await makeTask(db, dup, a, 'open');
    const kB = await makeTask(db, keep, b, 'open');
    const dB = await makeTask(db, dup, b, 'approved', { actualDate: today });
    const dC = await makeTask(db, dup, c, 'open');
    const kD = await makeTask(db, keep, d, 'approved', { actualDate: today });
    const dD = await makeTask(db, dup, d, 'approved', { actualDate: today });
    const site = async (id: string) => (await db.query('SELECT site_id FROM task_instances WHERE id = $1', [id])).rows[0].site_id as string;

    const pv = await admin.api.call('get', `/settings/site-merge/preview?keep=${keep.id}&duplicate=${dup.id}`);
    expect(pv.status).toBe(200);
    expect(pv.body.ok).toBe(false);
    const clashes = pv.body.clashes as { key: string; winner: string | null; needs_choice: boolean }[];
    expect(clashes.filter((x) => x.needs_choice)).toHaveLength(1);
    expect((pv.body.conflicts as { code: string }[]).map((x) => x.code)).toContain('choice_needed');
    const refused = await admin.api.call('post', '/settings/site-merge', { keep: keep.id, duplicate: dup.id, reason: 'Both sides have progress' });
    expect(refused.status).toBe(422);
    expect(await site(dB)).toBe(dup.id);

    const dDef = (await db.query('SELECT task_def_id FROM task_instances WHERE id = $1', [dD])).rows[0].task_def_id as string;
    const res = await admin.api.call('post', '/settings/site-merge', { keep: keep.id, duplicate: dup.id, reason: 'Created twice by the import', resolutions: [{ table: 'task_instances', key: dDef, choice: 'keep' }] });
    expect(res.status).toBe(200);
    expect(await site(kA)).toBe(keep.id);
    expect(await site(dA)).toBe(dup.id);
    expect(await site(dB)).toBe(keep.id);
    expect(await site(kB)).toBe(dup.id);
    expect(await site(dC)).toBe(keep.id);
    expect(await site(kD)).toBe(keep.id);
    expect(await site(dD)).toBe(dup.id);
    expect((await db.query('SELECT count(*)::int AS n FROM task_instances WHERE id = ANY($1::uuid[])', [[kA, dA, kB, dB, dC, kD, dD]])).rows[0].n).toBe(7);
  });

  it('the merge needs step-up (9342)', async () => {
    const fresh = await plainAdmin(app, db, false); // signed in, no step-up
    const keep = await makeSite(db, R, { prefix: 'SUK' });
    const dup = await makeSite(db, R, { prefix: 'SUD' });
    const res = await fresh.api.call('post', '/settings/site-merge', { keep: keep.id, duplicate: dup.id, reason: 'step-up first' });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('step_up_required');
    await fresh.api.stepUp(fresh.user.password);
    expect((await fresh.api.call('post', '/settings/site-merge', { keep: keep.id, duplicate: dup.id, reason: 'step-up first' })).status).toBe(200);
  });

  it('moves warehouse movements and weather too, and lists history stays (9115, Report2 R1)', async () => {
    const keep = await makeSite(db, R, { prefix: 'SMK' });
    const dup = await makeSite(db, R, { prefix: 'SMD' });
    const wh = (await db.query(
      `INSERT INTO wh_movements (entity_id, record_id, record_type, kind, site_id, region_id, is_global)
       VALUES (gen_random_uuid(), gen_random_uuid(), 'te_dn', 'issue', $1, $2, false) RETURNING id`, [dup.id, R])).rows[0].id as string;
    await db.query(
      `INSERT INTO site_weather (site_id, provider, latitude, longitude, forecast)
       VALUES ($1, 'open_meteo', 32.9, 13.19, '[]'::jsonb) ON CONFLICT (site_id) DO NOTHING`, [dup.id]);
    const hlcRec = await rec(dup.id);
    await db.query(
      `INSERT INTO hlc_pr_links (hlc_record_id, procurement_entity_id, site_id, region_id) VALUES ($1, gen_random_uuid(), $2, $3)`,
      [hlcRec, dup.id, R]);
    const pv = await admin.api.call('get', `/settings/site-merge/preview?keep=${keep.id}&duplicate=${dup.id}`);
    expect(pv.status).toBe(200);
    const moves = pv.body.moves as { table: string; rows: number }[];
    expect(moves.find((m) => m.table === 'hlc_pr_links')?.rows).toBe(1);
    expect(moves.find((m) => m.table === 'wh_movements')?.rows).toBe(1);
    expect(moves.find((m) => m.table === 'site_weather')?.rows).toBe(1);
    const res = await admin.api.call('post', '/settings/site-merge', { keep: keep.id, duplicate: dup.id, reason: 'Created twice by the import' });
    expect(res.status).toBe(200);
    expect((await db.query('SELECT site_id FROM wh_movements WHERE id = $1', [wh])).rows[0].site_id).toBe(keep.id);
    expect((await db.query('SELECT count(*)::int AS n FROM site_weather WHERE site_id = $1', [keep.id])).rows[0].n).toBe(1);
    expect((await db.query('SELECT count(*)::int AS n FROM wh_movements WHERE site_id = $1', [dup.id])).rows[0].n).toBe(0);
    const link = (await db.query('SELECT site_id, region_id FROM hlc_pr_links WHERE hlc_record_id = $1', [hlcRec])).rows[0];
    expect(link.site_id).toBe(keep.id);
    expect(link.region_id).toBe(R);
  });

  it('a user without the Settings right can neither preview nor merge', async () => {
    const eng: Actor = await actor(app, db);
    expect((await eng.api.call('post', '/settings/site-merge', { keep: '00000000-0000-4000-8000-000000000001', duplicate: '00000000-0000-4000-8000-000000000002', reason: 'No right' })).status).toBe(403);
    expect((await eng.api.call('get', '/settings/site-merge/preview?keep=00000000-0000-4000-8000-000000000001&duplicate=00000000-0000-4000-8000-000000000002')).status).toBe(403);
  });
});
