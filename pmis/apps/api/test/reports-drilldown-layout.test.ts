import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, makeSite, plainAdmin } from './wf-helpers';
import { printLayoutKeyForSection, resolvePrintColumns } from '../src/exports/report-print-columns';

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
    const site = await makeSite(db, 5, { prefix: 'DRILL' });
    await db.query(`INSERT INTO public.register_records (register_key, entity_id, site_id, region_id, is_global, state, data, is_current, updated_at)
      VALUES ($1, $2, $3, $4, false, 'entry', '{"code":"R14-DRILL","name":"Drill test record"}'::jsonb, true, now())`, [key, entity, site.id, site.region]);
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

/**
 * R1-4 print consumer: the one pure resolver the output paths run before
 * building a file. Null or absent prints like the screen; a saved list
 * selects, orders and widths (40..600); corrupt, unknown or duplicated
 * entries are cleaned without ever throwing or adding a column the caller
 * may not export.
 */
describe('resolvePrintColumns (print_columns consumer)', () => {
  const screen: { code: string; label_en: string; label_ar: string; width?: number }[] = [
    { code: 'site_code', label_en: 'Site ID', label_ar: 'رمز الموقع' },
    { code: 'task_code', label_en: 'Task Code', label_ar: 'رمز المهمة' },
    { code: 'task_name', label_en: 'Task', label_ar: 'المهمة', width: 200 },
    { code: 'due_date', label_en: 'Due Date', label_ar: 'تاريخ الاستحقاق' },
  ];
  const codes = (r: { code: string }[]) => r.map((c) => c.code);

  it('null, absent and unreadable values print like the screen', () => {
    for (const v of [null, undefined, 'garbage', 42, {}, [], [{ code: 'no_such', width: 100 }], [null, 'x', { code: 5 }, { width: 100 }]]) {
      expect(codes(resolvePrintColumns(v, screen))).toEqual(codes(screen));
    }
    expect(resolvePrintColumns(null, screen).map((c) => c.width)).toEqual([undefined, undefined, 200, undefined]);
  });

  it('applies the saved selection, order and widths, dropping unknown and duplicated codes (first wins)', () => {
    const r = resolvePrintColumns(
      [{ code: 'task_name', width: 300 }, { code: 'site_code', width: 90 }, { code: 'no_such', width: 100 }, { code: 'task_name', width: 50 }],
      screen,
    );
    expect(codes(r)).toEqual(['task_name', 'site_code']);
    expect(r.map((c) => c.width)).toEqual([300, 90]);
    expect(r[0]?.label_en).toBe('Task'); // labels ride along from the screen definition
  });

  it('clamps widths to 40..600 at and beyond the bounds, and falls back for an unreadable width', () => {
    const r = resolvePrintColumns(
      [{ code: 'site_code', width: 39 }, { code: 'task_code', width: 40 }, { code: 'due_date', width: 600 }, { code: 'task_name', width: 601 }],
      screen,
    );
    expect(r.map((c) => c.width)).toEqual([40, 40, 600, 600]);
    const bad = resolvePrintColumns([{ code: 'task_name', width: 'wide' }, { code: 'site_code', width: Number.NaN }], screen);
    expect(bad.map((c) => c.width)).toEqual([200, undefined]); // the screen width, else none
  });

  it('never adds a column outside the allowlist, saved or not, and the fallback respects it too', () => {
    const allow = ['site_code', 'task_code'];
    const r = resolvePrintColumns([{ code: 'due_date', width: 100 }, { code: 'site_code', width: 100 }], screen, allow);
    expect(codes(r)).toEqual(['site_code']);
    expect(codes(resolvePrintColumns(null, screen, new Set(['task_code'])))).toEqual(['task_code']);
    expect(codes(resolvePrintColumns([{ code: 'due_date', width: 100 }], screen, allow))).toEqual(allow);
  });

  it('does not mutate the screen columns', () => {
    resolvePrintColumns([{ code: 'task_name', width: 300 }], screen);
    expect(screen[2]?.width).toBe(200);
    expect('width' in (screen[0] as object)).toBe(false);
  });

  it('names the saved-layout key of a package section without carrying any project scope', () => {
    expect(printLayoutKeyForSection('tasks')).toBe('pmo_tasks');
    expect(printLayoutKeyForSection('sites')).toBe('pmo_sites');
    expect(printLayoutKeyForSection('issues')).toBe('src_issues');
  });
});
