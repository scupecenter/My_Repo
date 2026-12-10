import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';
import type { Actor } from './wf-helpers';

/**
 * XL-7 g1 (0.15.1411; spec docs/plans/specs/register-row-grouping.md 3.1):
 * GET /registers/{key}/records/groups?by=&then=&cols= - groups with count and number subtotals over the rows the list would
 * show the caller (same filters, same region scope); the column whitelist is the sort whitelist, 422 otherwise.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const KEY = 'lessons_learned';
const TAG = `grp${Date.now().toString(36)}`;
const NUM = `${TAG}_num`;
const CAT = `${TAG}_cat`;
const SUB = `${TAG}_sub`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  await db.query(
    `INSERT INTO register_fields (register_key, code, label_en, field_type, sort_order) VALUES ($1, $2, 'Group num', 'number', 996), ($1, $3, 'Group cat', 'text', 997), ($1, $4, 'Group sub', 'text', 998)`,
    [KEY, NUM, CAT, SUB],
  );
  await db.query(`SET session_replication_role = replica`);
  // global: A x1 (1,2,3 / sub p,p,q), B x1 (10 / q), blank category x2 (5, none)
  await db.query(
    `INSERT INTO register_records (entity_id, register_key, is_global, state, levels_required, data, created_at, updated_at)
     SELECT gen_random_uuid(), $1, true, 'entry', 3, jsonb_build_object('title', $2::text || '-' || g, $3::text, v, $4::text, c, $5::text, s), now(), now()
     FROM (VALUES (1, 1, 'A', 'p'), (2, 2, 'A', 'p'), (3, 3, 'A', 'q'), (4, 10, 'B', 'q'), (5, 5, '', 'p'), (6, NULL, NULL, 'p')) x(g, v, c, s)`,
    [KEY, TAG, NUM, CAT, SUB],
  );
  // region 2 only: category A, value 100
  await db.query(
    `INSERT INTO register_records (entity_id, register_key, is_global, region_id, site_id, state, levels_required, data, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, false, 2, gen_random_uuid(), 'entry', 3, jsonb_build_object('title', $2::text || '-r2', $3::text, 100, $4::text, 'A', $5::text, 'p'), now(), now())`,
    [KEY, TAG, NUM, CAT, SUB],
  );
  await db.query(`SET session_replication_role = DEFAULT`);
}, 120000);
afterAll(async () => {
  await db.query(`SET session_replication_role = replica`);
  await db.query(`DELETE FROM register_records WHERE register_key = $1 AND data ->> 'title' LIKE $2`, [KEY, `${TAG}%`]);
  await db.query(`DELETE FROM register_fields WHERE register_key = $1 AND code IN ($2, $3, $4)`, [KEY, NUM, CAT, SUB]);
  await db.query(`SET session_replication_role = DEFAULT`);
  await app.close();
  await db.end();
});

type G = { value: string | null; count: number; cols: Record<string, { count: number; sum: number | null; avg: number | null }>; children?: G[] };
type Body = { groups: G[]; more: boolean };
const get = (a: Actor, qs: string) => a.api.call('get', `/registers/${KEY}/records/groups?q=${TAG}&${qs}`);

describe('register record groups (0.15.1411)', () => {
  it('groups by one column with counts and sums, blanks last and merged', async () => {
    const res = await get(admin, `by=${CAT}&cols=${NUM}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const b = res.body as Body;
    expect(b.more).toBe(false);
    expect(b.groups.map((g) => [g.value, g.count])).toEqual([['A', 4], ['B', 1], [null, 2]]);
    expect(b.groups[0]!.cols[NUM]).toEqual({ count: 4, sum: 106, avg: 26.5 });
    expect(b.groups[2]!.cols[NUM]).toEqual({ count: 1, sum: 5, avg: 5 });
  });

  it('the group subtotals add up to the totals endpoint', async () => {
    const g = (await get(admin, `by=${CAT}&cols=${NUM}`)).body as Body;
    const t = (await admin.api.call('get', `/registers/${KEY}/records/totals?cols=${NUM}&q=${TAG}`)).body as { cols: Record<string, { count: number; sum: number }> };
    expect(g.groups.reduce((n, x) => n + x.cols[NUM]!.sum!, 0)).toBe(t.cols[NUM]!.sum);
    expect(g.groups.reduce((n, x) => n + x.cols[NUM]!.count, 0)).toBe(t.cols[NUM]!.count);
  });

  it('two levels nest and the parent sums its children', async () => {
    const res = await get(admin, `by=${CAT}&then=${SUB}&cols=${NUM}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const a = (res.body as Body).groups.find((g) => g.value === 'A')!;
    expect(a.children!.map((c) => [c.value, c.count])).toEqual([['p', 3], ['q', 1]]);
    expect(a.cols[NUM]).toEqual({ count: 4, sum: 106, avg: 26.5 });
  });

  it('respects the list filters', async () => {
    const res = await get(admin, `by=${CAT}&state=approved`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body as Body).groups).toEqual([]);
  });

  it('refuses an unknown column, the same column twice, a text subtotal column and a missing by', async () => {
    for (const qs of [`by=not_a_field`, `by=${CAT}&then=${CAT}`, `by=${CAT}&cols=${CAT}`, `cols=${NUM}`, `by=${CAT}&then=nope`]) {
      const res = await get(admin, qs);
      expect(res.status, `${qs}: ${JSON.stringify(res.body)}`).toBe(422);
    }
  });

  it('a region-limited caller groups only the rows they may read', async () => {
    const limited = await actor(app, db, { grants: [[KEY, 'view']], regions: [1] });
    const res = await get(limited, `by=${CAT}&cols=${NUM}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const a = (res.body as Body).groups.find((g) => g.value === 'A')!;
    expect(a.count).toBe(3); // the region-2 row (100) is not theirs
    expect(a.cols[NUM]!.sum).toBe(6);
  });
});
