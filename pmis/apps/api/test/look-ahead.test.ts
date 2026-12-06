import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** Migration 8263: FT2-09, the Look-Ahead Plan register. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('look_ahead register', () => {
  it('is listed with two levels, its fields and the template', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const res = await api.call('get', '/registers');
    expect(res.status).toBe(200);
    const def = (res.body.items as { register_key: string; approval_levels: number; site_scoped: boolean; fields: { code: string }[] }[]).find((r) => r.register_key === 'look_ahead');
    expect(def?.approval_levels).toBe(2);
    expect(def?.site_scoped).toBe(true);
    expect(def?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(['week_start', 'activity', 'planned_start', 'planned_end', 'readiness']));
    const tpl = await db.query(`SELECT 1 FROM template_definitions WHERE template_id = 'TPL-LOOK-AHEAD' AND register_key = 'look_ahead'`);
    expect(tpl.rowCount).toBe(1);
  });

  it('seeds no matrix holder and is a part of the data reset', async () => {
    const holders = await db.query(`SELECT count(*)::int AS n FROM matrix_cells WHERE register_key = 'look_ahead' AND region_id IS NULL`);
    expect(holders.rows[0].n).toBe(0);
    const part = await db.query(`SELECT 1 FROM data_reset_parts() p WHERE p.code = 'look_ahead'`);
    expect(part.rowCount).toBe(1);
  });

  it('keeps its lists in Settings and declares its links without enforcing them', async () => {
    const lists = await db.query(`SELECT count(*)::int AS n FROM list_catalogues WHERE code = ANY($1::text[])`, [['LookAheadHorizon', 'LookAheadConstraint', 'LookAheadReady']]);
    expect(lists.rows[0].n).toBe(3);
    const links = await db.query(`SELECT count(*)::int AS n, count(*) FILTER (WHERE enforce)::int AS enforced FROM register_links WHERE register_key = 'look_ahead'`);
    expect(links.rows[0].enforced).toBe(0);
    expect(links.rows[0].n).toBeGreaterThanOrEqual(1);
  });
});
