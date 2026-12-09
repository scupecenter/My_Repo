import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** FT2-13 (migration 8616): the Competencies register. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('staff_competencies register', () => {
  it('is listed with two levels, its fields and the template', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const res = await api.call('get', '/registers');
    expect(res.status).toBe(200);
    const def = (res.body.items as { register_key: string; approval_levels: number; site_scoped: boolean; module_key: string; fields: { code: string }[] }[]).find((r) => r.register_key === 'staff_competencies');
    expect(def?.approval_levels).toBe(2);
    expect(def?.site_scoped).toBe(false);
    expect(def?.module_key).toBe('competencies');
    expect(def?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(['employee_no', 'holder_name', 'competency', 'competency_level', 'expiry_date']));
    const tpl = await db.query(`SELECT 1 FROM template_definitions WHERE template_id = 'TPL-STAFF-COMPETENCIES' AND register_key = 'staff_competencies' AND module_key = 'competencies'`);
    expect(tpl.rowCount).toBe(1);
  });

  it('feeds the expiry radar, adds no matrix holder and is a data reset part', async () => {
    const radar = await db.query(`SELECT value->'registers'->'staff_competencies'->>'field' AS f FROM settings WHERE key = 'expiry.radar'`);
    expect(radar.rows[0]?.f).toBe('expiry_date');
    const holders = await db.query(`SELECT count(*)::int AS n FROM matrix_cells WHERE register_key = 'staff_competencies' AND region_id IS NULL`);
    expect(holders.rows[0].n).toBe(0);
    const part = await db.query(`SELECT 1 FROM data_reset_parts() p WHERE p.code = 'staff_competencies'`);
    expect(part.rowCount).toBe(1);
  });
});
