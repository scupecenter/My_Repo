import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';
import type { Actor } from './wf-helpers';

/**
 * XL-6 e2 (the calculated-columns spec, docs/plans/specs/register-calculated-columns.md): the grid's number paths take a
 * computed column. A computed column is stored as field_type 'number' + derived + options.formula, so the sort whitelist
 * (0.15.1373), the values checklist (0.15.1374), the totals (0.15.1376) and the advanced filter's number operators (the
 * number range included) already accept it - this suite pins that, each within the caller's filtered scope.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const KEY = 'lessons_learned';
const TAG = `cgrid${Date.now().toString(36)}`;
const TEXT = `${TAG}_text`;
const COMP = `${TAG}_comp`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  await db.query(
    `INSERT INTO register_fields (register_key, code, label_en, field_type, sort_order) VALUES ($1, $2, 'Grid probe text', 'text', 997)`,
    [KEY, TEXT],
  );
  await db.query(
    `INSERT INTO register_fields (register_key, code, label_en, field_type, sort_order, derived, in_filter, options)
     VALUES ($1, $2, 'Grid probe computed', 'number', 998, true, true, $3::jsonb)`,
    [KEY, COMP, JSON.stringify({ formula: { op: 'sum', a: 'qa', b: 'qb' } })],
  );
  await db.query(`SET session_replication_role = replica`); // bulk fixture: no row triggers (the values are pre-computed)
  // 20 rows: text 'alpha' on g <= 10 else 'beta'; the computed value 100 - (g % 13), blank on g % 4 = 0
  await db.query(
    `INSERT INTO register_records (entity_id, register_key, record_type, is_global, state, levels_required, data, created_at, updated_at)
     SELECT gen_random_uuid(), $1, NULL, true, 'entry', 3,
       jsonb_build_object('title', $2 || '-' || g, $3::text, CASE WHEN g <= 10 THEN 'alpha' ELSE 'beta' END,
                          $4::text, CASE WHEN g % 4 = 0 THEN NULL ELSE to_jsonb((100 - g % 13)::numeric) END),
       now() - (g || ' seconds')::interval, now() FROM generate_series(1, 20) g`,
    [KEY, TAG, TEXT, COMP],
  );
  await db.query(`SET session_replication_role = DEFAULT`);
}, 120000);
afterAll(async () => {
  await db.query(`SET session_replication_role = replica`);
  await db.query(`DELETE FROM register_records WHERE register_key = $1 AND data ->> 'title' LIKE $2`, [KEY, `${TAG}%`]);
  await db.query(`DELETE FROM register_fields WHERE register_key = $1 AND code IN ($2, $3)`, [KEY, TEXT, COMP]);
  await db.query(`SET session_replication_role = DEFAULT`);
  await app.close();
  await db.end();
});

const get = (qs: string) => admin.api.call('get', `/registers/${KEY}/records?q=${TAG}&limit=100&${qs}`);
const vals = (res: { body: { items: { data: Record<string, unknown> }[] } }) => res.body.items.map((i) => i.data[COMP] as number | undefined);

describe('a computed column on the register grid (XL-6 e2)', () => {
  it('sorts numerically, blanks last, both directions (0.15.1373)', async () => {
    const asc = await get(`sort=${COMP}.asc`);
    expect(asc.status, JSON.stringify(asc.body)).toBe(200);
    const filled = vals(asc).filter((v): v is number => v !== undefined && v !== null);
    expect([...filled].sort((a, b) => a - b)).toEqual(filled);
    expect(asc.body.items.length).toBe(20);
    expect(vals(asc).slice(filled.length).every((v) => v === undefined || v === null)).toBe(true);
    const desc = await get(`sort=${COMP}.desc`);
    const dfilled = vals(desc).filter((v): v is number => v !== undefined && v !== null);
    expect([...dfilled].sort((a, b) => b - a)).toEqual(dfilled);
  });

  it('lists its distinct values with counts in the checklist, narrowed by the active filter (0.15.1374)', async () => {
    const all = await admin.api.call('get', `/registers/${KEY}/columns/${COMP}/values?q=${TAG}`);
    expect(all.status, JSON.stringify(all.body)).toBe(200);
    const total = all.body.values.reduce((n: number, v: { count: number }) => n + v.count, 0);
    expect(total).toBe(20);
    expect(all.body.values.some((v: { value: string | null }) => v.value === null)).toBe(true); // the blanks
    // the same values within a filtered scope only (alpha rows: g <= 10, blanks on g 4 and 8)
    const filter = encodeURIComponent(JSON.stringify({ op: 'and', items: [{ field: `f:${TEXT}`, operator: 'is', value: 'alpha' }] }));
    const some = await admin.api.call('get', `/registers/${KEY}/columns/${COMP}/values?q=${TAG}&filter=${filter}`);
    expect(some.status, JSON.stringify(some.body)).toBe(200);
    expect(some.body.values.reduce((n: number, v: { count: number }) => n + v.count, 0)).toBe(10);
  });

  it('counts, sums and averages in the totals row (0.15.1376)', async () => {
    const res = await admin.api.call('get', `/registers/${KEY}/records/totals?q=${TAG}&cols=${COMP}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const col = res.body.cols[COMP];
    expect(col.count).toBe(15); // 20 rows, 5 blanks (g % 4 = 0)
    const expected = Array.from({ length: 20 }, (_, i) => i + 1).filter((g) => g % 4 !== 0).map((g) => 100 - (g % 13));
    expect(Number(col.sum)).toBeCloseTo(expected.reduce((a, b) => a + b, 0), 6);
    expect(Number(col.avg)).toBeCloseTo(expected.reduce((a, b) => a + b, 0) / expected.length, 6);
  });

  it('is offered as a number field of the filter catalog and takes the number range', async () => {
    const cat = await admin.api.call('get', `/saved-views/filter-fields?screen_key=register-${KEY}`);
    expect(cat.status, JSON.stringify(cat.body)).toBe(200);
    expect(cat.body.items.find((f: { key: string }) => f.key === `f:${COMP}`)).toMatchObject({ type: 'number' });
    const filter = encodeURIComponent(JSON.stringify({ op: 'and', items: [{ field: `f:${COMP}`, operator: 'between', value: [90, 100] }] }));
    const res = await get(`filter=${filter}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const got = vals(res).filter((v): v is number => v !== undefined && v !== null);
    expect(got.length).toBeGreaterThan(0);
    expect(got.every((v) => v >= 90 && v <= 100)).toBe(true);
    // the rows the range excludes stay out
    expect(res.body.counts.filtered).toBeLessThan(20);
    const gt = encodeURIComponent(JSON.stringify({ op: 'and', items: [{ field: `f:${COMP}`, operator: 'gt', value: 98 }] }));
    const over = await get(`filter=${gt}`);
    expect(over.status).toBe(200);
    expect(vals(over).every((v) => v !== undefined && (v as number) > 98)).toBe(true);
  });
});
