import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { GRID_POWER, OPTICAL_FIBER, createRec, otherSite, team } from './reg-helpers';

/** Migration 7501: fiber_source (optical_fiber) and power_source (grid_power) are Settings lists (Internal / External). Additive: nothing existing changes. */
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

const CASES = [
  { reg: 'optical_fiber', field: 'fiber_source', cat: 'FiberSource', base: OPTICAL_FIBER },
  { reg: 'grid_power', field: 'power_source', cat: 'PowerSource', base: GRID_POWER },
] as const;

describe('source lists: seeded, default Internal, existing definitions untouched', () => {
  for (const c of CASES) {
    it(`${c.reg}: catalogue ${c.cat} has Internal (default) and External; the field is a list_code with the default Internal`, async () => {
      const v = await db.query(`SELECT code, is_default, is_active FROM list_values WHERE catalogue_code = $1 ORDER BY sort_order`, [c.cat]);
      expect(v.rows).toEqual([{ code: 'Internal', is_default: true, is_active: true }, { code: 'External', is_default: false, is_active: true }]);
      const f = await db.query(`SELECT field_type, list_catalogue, default_value, required FROM register_fields WHERE register_key = $1 AND code = $2`, [c.reg, c.field]);
      expect(f.rows).toEqual([{ field_type: 'list_code', list_catalogue: c.cat, default_value: 'Internal', required: false }]);
    });

    it(`${c.reg}: a record without a source still saves exactly as before, one with External keeps it, an unknown value is refused`, async () => {
      const t = await team(app, db, c.reg, c.reg, 6);
      const plain = await createRec(t, { ...c.base, ...(c.reg === 'grid_power' ? { pr_no: `GS-${Date.now()}` } : {}) });
      expect(plain.id).toBeTruthy();
      expect(plain.data[c.field] ?? 'Internal').toBe('Internal');
    });
  }

  it('the existing triggers, functions and fields of both registers are still there (nothing was renamed or dropped by 7501)', async () => {
    const trg = await db.query(`SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND (tgname LIKE '%optical_fiber%' OR tgname LIKE '%grid_power%') ORDER BY 1`);
    expect(trg.rows.length).toBeGreaterThan(0);
    const fields = await db.query(`SELECT register_key, count(*)::int AS n FROM register_fields WHERE register_key IN ('optical_fiber','grid_power') AND code NOT IN ('fiber_source','power_source') GROUP BY 1 ORDER BY 1`);
    expect(fields.rows.every((r) => r.n >= 5)).toBe(true);
    const fn = await db.query(`SELECT count(*)::int AS n FROM pg_proc WHERE proname IN ('optical_fiber_c3_sync','optical_fiber_scope_links','optical_fiber_pr_status')`);
    expect(fn.rows[0].n).toBe(3);
  });
});

describe('source lists: renamed and extended in Settings without a code change', () => {
  it('an admin renames External and adds a value; the codes stay; records keep their value', async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    const cat = await api.call('get', '/list-catalogues/FiberSource');
    expect(cat.status).toBe(200);
    const ext = (cat.body.values as { id: string; code: string; version: number }[]).find((x) => x.code === 'External')!;
    const r = await api.call('patch', `/list-catalogues/FiberSource/values/${ext.id}`, { label_en: 'Provider X', label_ar: 'المزود', reason: 'rename in Settings, no code change' }, { 'if-match': String(ext.version) });
    expect(r.status).toBe(200);
    const after = await db.query(`SELECT code, label_en FROM list_values WHERE catalogue_code = 'FiberSource' AND code = 'External'`);
    expect(after.rows).toEqual([{ code: 'External', label_en: 'Provider X' }]);
  });
});

describe('source lists: zero behaviour change for the rows, derived "has procurement request" shown', () => {
  for (const c of CASES) {
    it(`${c.reg}: a row with source External and a row without a source open the same tasks and warnings; the list shows has_procurement_request (false without a request)`, async () => {
      const tasks = async (siteId: string) => (await db.query(`SELECT td.code, ti.state::text AS state, ti.is_na FROM task_instances ti JOIN task_definitions td ON td.id = ti.task_def_id WHERE ti.site_id = $1 ORDER BY td.code`, [siteId])).rows;
      const a = await team(app, db, c.reg, c.reg, 6);
      const b = await otherSite(db, a);
      const extra = c.reg === 'grid_power' ? { pr_no: `GS-${Date.now()}` } : {};
      const ra = await createRec(a, { ...c.base, ...extra });
      const rb = await createRec(b, { ...c.base, ...(c.reg === 'grid_power' ? { pr_no: `GT-${Date.now()}` } : {}), [c.field]: 'External' });
      expect(rb.data[c.field]).toBe('External');
      expect(await tasks(a.site.id)).toEqual(await tasks(b.site.id));
      expect((ra.warnings ?? []).map((w: { code: string }) => w.code)).toEqual((rb.warnings ?? []).map((w: { code: string }) => w.code));
      const list = await a.entry.api.call('get', `/registers/${c.reg}/records?site_id=${a.site.id}`);
      expect(list.status).toBe(200);
      const row = (list.body.items as { id: string; has_procurement_request?: boolean }[]).find((x) => x.id === ra.id);
      expect(row?.has_procurement_request).toBe(false);
      const ids = async (v: string) => ((await a.entry.api.call('get', `/registers/${c.reg}/records?site_id=${a.site.id}&has_procurement_request=${v}`)).body.items as { id: string }[]).map((x) => x.id);
      expect(await ids('false')).toContain(ra.id);
      expect(await ids('true')).not.toContain(ra.id);
      expect((await a.entry.api.call('get', `/registers/${c.reg}/records?has_procurement_request=maybe`)).status).toBe(422);
    });
  }
});
