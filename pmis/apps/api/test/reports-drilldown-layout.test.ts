import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';

/** Contract 0.15.9908 (migration 10101): drill-down and per-user report layouts. */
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

const KEY = 'view:register-sites:11111111-1111-1111-1111-111111111111';
const enc = (k: string) => encodeURIComponent(k);

describe('per-user report layouts (10101)', () => {
  it('saves, reads, refuses a bad width and a bad key, deletes, and stays per user', async () => {
    const a = await plainAdmin(app, db);
    const b = await plainAdmin(app, db);
    const layout = { columns: [{ code: 'name', width: 200 }, { code: 'code', width: 80 }], print_columns: [{ code: 'name', width: 120 }] };
    expect((await a.api.call('put', `/exports/layouts/by-key/${enc('bad key!')}`, layout)).status).toBe(422);
    expect((await a.api.call('put', `/exports/layouts/by-key/${enc(KEY)}`, { columns: [{ code: 'name', width: 10 }] })).status).toBe(422);
    expect((await a.api.call('put', `/exports/layouts/by-key/${enc(KEY)}`, { columns: [{ code: 'name', width: 601 }] })).status).toBe(422);
    expect((await a.api.call('put', `/exports/layouts/by-key/${enc(KEY)}`, { columns: [{ code: 'name', width: 200, extra: 1 }] })).status).toBe(422);
    const saved = await a.api.call('put', `/exports/layouts/by-key/${enc(KEY)}`, layout);
    expect(saved.status).toBe(200);
    expect(saved.body.layout).toEqual(layout);
    // PLAN14-07: the saved layout proves its version and date from the one stored row.
    expect(saved.body.version).toBe(1);
    expect(saved.body.saved_at).toBeTruthy();
    expect(saved.body.source).toBe('report_layouts');
    const resaved = await a.api.call('put', `/exports/layouts/by-key/${enc(KEY)}`, layout);
    expect(resaved.body.version).toBe(2);
    expect(resaved.body.saved_at >= saved.body.saved_at).toBe(true);
    const got = await a.api.call('get', `/exports/layouts/by-key/${enc(KEY)}`);
    expect(got.status).toBe(200);
    expect(got.body.layout).toEqual(layout);
    expect((await b.api.call('get', `/exports/layouts/by-key/${enc(KEY)}`)).body.layout).toBeNull(); // another user's layout is invisible
    const gone = await a.api.call('delete', `/exports/layouts/by-key/${enc(KEY)}`);
    expect(gone.status).toBe(200);
    expect((await a.api.call('get', `/exports/layouts/by-key/${enc(KEY)}`)).body.layout).toBeNull();
  });

  it('a layout without a print layout prints like the screen', async () => {
    const a = await plainAdmin(app, db);
    const saved = await a.api.call('put', `/exports/layouts/by-key/${enc(KEY)}`, { columns: [{ code: 'name', width: 150 }] });
    expect(saved.status).toBe(200);
    expect(saved.body.layout.print_columns).toBeNull();
    await a.api.call('delete', `/exports/layouts/by-key/${enc(KEY)}`);
  });
});

describe('drill-down (10101)', () => {
  it('an unknown kind, a ghost PMO/risk/cost id (table present or not) and an unknown site are 404', async () => {
    const a = await plainAdmin(app, db);
    const id = randomUUID();
    expect((await a.api.call('get', `/exports/drill/no_such_kind/${id}`)).status).toBe(404);
    expect((await a.api.call('get', `/exports/drill/portfolio/${id}`)).status).toBe(404);
    expect((await a.api.call('get', `/exports/drill/project/${id}`)).status).toBe(404);
    expect((await a.api.call('get', `/exports/drill/programme/${id}`)).status).toBe(404);
    expect((await a.api.call('get', `/exports/drill/risk/${id}`)).status).toBe(404);
    expect((await a.api.call('get', `/exports/drill/cost/${id}`)).status).toBe(404);
    expect((await a.api.call('get', `/exports/drill/site/${id}`)).status).toBe(404);
  });

  it('a register record resolves to its page with the register and the record in the trail', async () => {
    const a = await plainAdmin(app, db);
    const iss = await db.query(`SELECT register_key FROM register_definitions WHERE is_active AND register_key = 'issues'`);
    const key = iss.rows.length ? 'issues' : ((await db.query(`SELECT register_key FROM register_definitions WHERE is_active ORDER BY register_key LIMIT 1`)).rows[0] as { register_key: string }).register_key;
    const entity = randomUUID();
    await db.query(`INSERT INTO public.register_records (register_key, entity_id, region_id, state, data, is_current, updated_at)
      VALUES ($1, $2, (SELECT id FROM public.regions ORDER BY id LIMIT 1), 'entry', '{"code":"R14-DRILL","name":"Drill test record"}'::jsonb, true, now())`, [key, entity]);
    try {
      const res = await a.api.call('get', `/exports/drill/${key}/${entity}`);
      expect(res.status).toBe(200);
      expect(res.body.kind).toBe(key);
      expect(res.body.id).toBe(entity);
      expect(res.body.path).toBe(`/registers/${key}/records/${entity}`);
      expect(res.body.title).toBe('R14-DRILL');
      expect(res.body.trail).toHaveLength(2);
      expect(res.body.trail[0].path).toBe(`/registers/${key}`);
      expect(res.body.trail[1].label).toBe('R14-DRILL');
    } finally {
      await db.query(`DELETE FROM public.register_records WHERE register_key = $1 AND entity_id = $2`, [key, entity]);
    }
  });

  it('PLAN14-07: reports view alone never opens an excluded project; membership does', async () => {
    const has = await db.query(`SELECT to_regclass('public.projects') AS t, to_regclass('public.project_members') AS m`);
    if (!has.rows[0].t || !has.rows[0].m) return;
    const reader = await actor(app, db, { grants: [['reports', 'view']], level: 'view' });
    const proj = randomUUID();
    const code = `R14${Date.now().toString(36).toUpperCase()}`.slice(0, 30);
    await db.query(`INSERT INTO public.projects (id, code, name_en) VALUES ($1, $2, 'Excluded drill project')`, [proj, code]);
    try {
      const denied = await reader.api.call('get', `/exports/drill/project/${proj}`);
      expect(denied.status).toBe(403);
      expect(JSON.stringify(denied.body)).not.toContain('Excluded drill project');
      await db.query(`INSERT INTO public.project_members (project_id, user_id) VALUES ($1, $2)`, [proj, reader.user.id]);
      const allowed = await reader.api.call('get', `/exports/drill/project/${proj}`);
      expect(allowed.status).toBe(200);
      expect(allowed.body.path).toBe(`/reports/drill/project/${proj}`);
    } finally {
      await db.query(`DELETE FROM public.project_members WHERE project_id = $1`, [proj]);
      await db.query(`DELETE FROM public.projects WHERE id = $1`, [proj]);
    }
  });
});
