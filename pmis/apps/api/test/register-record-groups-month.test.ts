import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';
import type { Actor } from './wf-helpers';

/** 0.15.9525: GET /registers/{key}/records/groups?bucket=month groups a date field by calendar month; any other bucket value is 422, other columns are unchanged. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const KEY = 'lessons_learned';
const TAG = `gbm${Date.now().toString(36)}`;
const DUE = `${TAG}_due`;
const CAT = `${TAG}_cat`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  await db.query(`INSERT INTO register_fields (register_key, code, label_en, field_type, sort_order) VALUES ($1, $2, 'Group due', 'date', 996), ($1, $3, 'Group cat', 'text', 997)`, [KEY, DUE, CAT]);
  await db.query(`SET session_replication_role = replica`);
  await db.query(
    `INSERT INTO register_records (entity_id, register_key, is_global, state, levels_required, data, created_at, updated_at)
     SELECT gen_random_uuid(), $1::text, true, 'entry', 3, jsonb_build_object('title', $2 || '-' || g, $3::text, d, $4::text, c), now(), now()
     FROM (VALUES (1, '2026-11-30', 'A'), (2, '2026-12-01', 'A'), (3, '2026-12-30', 'B'), (4, NULL, 'B')) x(g, d, c)`,
    [KEY, TAG, DUE, CAT],
  );
  await db.query(`SET session_replication_role = DEFAULT`);
}, 120000);
afterAll(async () => {
  await db.query(`SET session_replication_role = replica`);
  await db.query(`DELETE FROM register_records WHERE register_key = $1 AND data ->> 'title' LIKE $2`, [KEY, `${TAG}%`]);
  await db.query(`DELETE FROM register_fields WHERE register_key = $1 AND code IN ($2, $3)`, [KEY, DUE, CAT]);
  await db.query(`SET session_replication_role = DEFAULT`);
  await app.close();
  await db.end();
});

type G = { value: string | null; count: number; children?: G[] };
const get = (qs: string) => admin.api.call('get', `/registers/${KEY}/records/groups?q=${TAG}&${qs}`);

describe('register record groups by month (0.15.9525)', () => {
  it('groups a date field by day, and by calendar month with bucket=month, blanks last', async () => {
    const day = (await get(`by=${DUE}`)).body as { groups: G[] };
    expect(day.groups.map((g) => [g.value, g.count])).toEqual([['2026-11-30', 1], ['2026-12-01', 1], ['2026-12-30', 1], [null, 1]]);
    const month = (await get(`by=${DUE}&bucket=month`)).body as { groups: G[] };
    expect(month.groups.map((g) => [g.value, g.count])).toEqual([['2026-11', 1], ['2026-12', 2], [null, 1]]);
  });
  it('buckets only the date level of a two level grouping and leaves other columns as they are', async () => {
    const r = (await get(`by=${CAT}&then=${DUE}&bucket=month`)).body as { groups: G[] };
    expect(r.groups.map((g) => [g.value, g.count, (g.children ?? []).map((c) => [c.value, c.count])])).toEqual([
      ['A', 2, [['2026-11', 1], ['2026-12', 1]]],
      ['B', 2, [['2026-12', 1], [null, 1]]],
    ]);
  });
  it('answers 422 for any other bucket value', async () => {
    const r = await get(`by=${DUE}&bucket=week`);
    expect(r.status).toBe(422);
  });
});
