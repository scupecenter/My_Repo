import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';
import type { Actor } from './wf-helpers';

/**
 * Grid Excel features, batch 2 (0.15.1374; spec docs/plans/specs/grid-excel-features.md S2):
 * GET /registers/{key}/columns/{col}/values - the distinct values of one column within the rows the register list would
 * show the caller, top 50 by count, null for the blanks, a `more` flag, the sort whitelist, and the caller's region scope.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const KEY = 'lessons_learned';
const TAG = `cvals${Date.now().toString(36)}`;
const TEXT = `${TAG}_text`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  await db.query(`INSERT INTO register_fields (register_key, code, label_en, field_type, sort_order) VALUES ($1, $2, 'Values probe', 'text', 995)`, [KEY, TEXT]);
  await db.query(`SET session_replication_role = replica`); // bulk fixture: no row triggers
  // 12 global records: alpha x6, beta x4, gamma x1, blank x1
  await db.query(
    `INSERT INTO register_records (entity_id, register_key, is_global, state, levels_required, data, created_at, updated_at)
     SELECT gen_random_uuid(), $1, true, 'entry', 3,
       jsonb_build_object('title', $2::text || '-' || g, $3::text, CASE WHEN g <= 6 THEN 'alpha' WHEN g <= 10 THEN 'beta' WHEN g = 11 THEN 'gamma' ELSE NULL END),
       now() - (g || ' seconds')::interval, now() FROM generate_series(1, 12) g`,
    [KEY, TAG, TEXT],
  );
  // region-scoped records: region 1 (delta x3), region 2 (epsilon x3)
  await db.query(
    `INSERT INTO register_records (entity_id, register_key, is_global, region_id, site_id, state, levels_required, data, created_at, updated_at)
     SELECT gen_random_uuid(), $1, false, reg, gen_random_uuid(), 'entry', 3, jsonb_build_object('title', $2::text || '-r' || reg || '-' || g, $3::text, val), now(), now()
     FROM (SELECT 1 AS reg, 'delta' AS val, generate_series(1, 3) AS g UNION ALL SELECT 2, 'epsilon', generate_series(1, 3)) x`,
    [KEY, TAG, TEXT],
  );
  // 60 distinct values for the `more` flag
  await db.query(
    `INSERT INTO register_records (entity_id, register_key, is_global, state, levels_required, data, created_at, updated_at)
     SELECT gen_random_uuid(), $1, true, 'entry', 3, jsonb_build_object('title', $2::text || '-many-' || g, $3::text, 'many' || g), now(), now() FROM generate_series(1, 60) g`,
    [KEY, TAG, TEXT],
  );
  await db.query(`SET session_replication_role = DEFAULT`);
}, 120000);
afterAll(async () => {
  await db.query(`SET session_replication_role = replica`);
  await db.query(`DELETE FROM register_records WHERE register_key = $1 AND data ->> 'title' LIKE $2`, [KEY, `${TAG}%`]);
  await db.query(`DELETE FROM register_fields WHERE register_key = $1 AND code = $2`, [KEY, TEXT]);
  await db.query(`SET session_replication_role = DEFAULT`);
  await app.close();
  await db.end();
});

type ValuesBody = { values: { value: string | null; count: number }[]; more: boolean };
const get = (a: Actor, col: string, qs = '') => a.api.call('get', `/registers/${KEY}/columns/${col}/values?q=${TAG}${qs}`);

describe('register column values (0.15.1374)', () => {
  it('lists the distinct values by count, top 50 with the more flag', async () => {
    const res = await get(admin, TEXT);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as ValuesBody;
    expect(body.values[0]).toEqual({ value: 'alpha', count: 6 });
    expect(body.values.find((v) => v.value === 'beta')?.count).toBe(4);
    const counts = body.values.map((v) => v.count);
    expect([...counts].sort((a, b) => b - a)).toEqual(counts);
    expect(body.more).toBe(true); // the 60 'many' values overflow the top 50
    expect(body.values.length).toBe(50);
  });

  it('reports the blanks as a null value', async () => {
    const res = await get(admin, TEXT, '-1'); // matches TAG-1, TAG-10, TAG-11, TAG-12: alpha, beta, gamma and the blank
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as ValuesBody;
    expect(body.more).toBe(false);
    expect(body.values.some((v) => v.value === null && v.count === 1)).toBe(true);
  });

  it('respects the list filters', async () => {
    const all = (await get(admin, 'state')).body as ValuesBody;
    expect(all.values.every((v) => v.value === 'entry')).toBe(true);
    const res = await get(admin, TEXT, '&state=approved');
    expect((res.body as ValuesBody).values).toHaveLength(0);
  });

  it('refuses a column outside the whitelist', async () => {
    const res = await get(admin, 'not_a_column');
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).toContain('/col');
  });

  it('a region-limited caller sees only the values of the rows they may read', async () => {
    const limited = await actor(app, db, { grants: [[KEY, 'view']], regions: [1] });
    const res = await get(limited, TEXT, '-r');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const vals = (res.body as ValuesBody).values.map((v) => v.value);
    expect(vals).toContain('delta');
    expect(vals).not.toContain('epsilon');
  });
});
