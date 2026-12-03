import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';
import type { Actor } from './wf-helpers';

/**
 * Grid Excel features, batch 3 (0.15.3016; spec docs/plans/specs/grid-excel-features.md S3):
 * GET /registers/{key}/records/totals?cols= - count, sum and average of number columns over the rows the register list would show the caller;
 * only active number fields (422 otherwise), a bad stored value counts as blank, and the caller's region scope applies.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const KEY = 'lessons_learned';
const TAG = `tot${Date.now().toString(36)}`;
const NUM = `${TAG}_num`;
const TXT = `${TAG}_txt`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  await db.query(`INSERT INTO register_fields (register_key, code, label_en, field_type, sort_order) VALUES ($1, $2, 'Totals number', 'number', 996), ($1, $3, 'Totals text', 'text', 997)`, [KEY, NUM, TXT]);
  await db.query(`SET session_replication_role = replica`);
  // global records: 10, 20, 30, one blank, one bad value
  await db.query(
    `INSERT INTO register_records (entity_id, register_key, is_global, state, levels_required, data, created_at, updated_at)
     SELECT gen_random_uuid(), $1, true, 'entry', 3, jsonb_build_object('title', $2 || '-' || g, $3, v), now(), now()
     FROM (VALUES (1, '10'), (2, '20'), (3, '30'), (4, NULL), (5, 'abc')) t(g, v)`,
    [KEY, TAG, NUM],
  );
  // region-scoped records: region 1 holds 100, region 2 holds 1000
  await db.query(
    `INSERT INTO register_records (entity_id, register_key, is_global, region_id, state, levels_required, data, created_at, updated_at)
     SELECT gen_random_uuid(), $1, false, reg, 'entry', 3, jsonb_build_object('title', $2 || '-r' || reg, $3, val), now(), now()
     FROM (VALUES (1, '100'), (2, '1000')) x(reg, val)`,
    [KEY, TAG, NUM],
  );
  await db.query(`SET session_replication_role = DEFAULT`);
}, 120000);
afterAll(async () => {
  await db.query(`SET session_replication_role = replica`);
  await db.query(`DELETE FROM register_records WHERE register_key = $1 AND data ->> 'title' LIKE $2`, [KEY, `${TAG}%`]);
  await db.query(`DELETE FROM register_fields WHERE register_key = $1 AND code IN ($2, $3)`, [KEY, NUM, TXT]);
  await db.query(`SET session_replication_role = DEFAULT`);
  await app.close();
  await db.end();
});

type TotalsBody = { totals: Record<string, { count: number; sum: number | null; avg: number | null }> };
const get = (a: Actor, cols: string, qs = '') => a.api.call('get', `/registers/${KEY}/records/totals?cols=${cols}&q=${TAG}${qs}`);

describe('register totals (0.15.3016)', () => {
  it('sums the number column over the permitted rows; blank and bad values do not count', async () => {
    const res = await get(admin, NUM);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const t = (res.body as TotalsBody).totals[NUM]!;
    expect(t.count).toBe(5); // 10, 20, 30, 100, 1000
    expect(t.sum).toBe(1160);
    expect(t.avg).toBeCloseTo(232, 5);
  });

  it('follows the list filters', async () => {
    const res = await get(admin, NUM, '&region_id=1');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body as TotalsBody).totals[NUM]).toEqual({ count: 1, sum: 100, avg: 100 });
  });

  it('answers null sum and average when nothing matches', async () => {
    const res = await get(admin, NUM, '&state=approved');
    expect((res.body as TotalsBody).totals[NUM]).toEqual({ count: 0, sum: null, avg: null });
  });

  it('refuses a column that is not an active number field, no columns, and more than 12', async () => {
    for (const cols of [TXT, 'not_a_column', 'state', '', `${NUM},${NUM}`, Array.from({ length: 13 }, (_, i) => `c${i}`).join(',')]) {
      const res = await get(admin, cols);
      expect(res.status, cols).toBe(422);
      expect(JSON.stringify(res.body)).toContain('/cols');
    }
  });

  it('a region-limited caller totals only the rows they may read', async () => {
    const limited = await actor(app, db, { grants: [[KEY, 'view']], regions: [1] });
    const res = await get(limited, NUM);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const t = (res.body as TotalsBody).totals[NUM]!;
    expect(t.sum).toBe(160); // the global 10, 20, 30 and region 1 (100); region 2 (1000) is out of scope
    expect(t.count).toBe(4);
  });

  it('a caller without the register view right gets 403', async () => {
    const none = await actor(app, db, { grants: [], regions: [1] });
    const res = await get(none, NUM);
    expect([403, 404]).toContain(res.status);
  });
});
