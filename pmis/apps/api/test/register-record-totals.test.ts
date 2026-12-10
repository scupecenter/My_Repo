import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';
import type { Actor } from './wf-helpers';

/**
 * Grid Excel features, batch 3 (0.15.1376; spec docs/plans/specs/grid-excel-features.md S3):
 * GET /registers/{key}/records/totals?cols=a,b - per numeric column { count, sum, avg } over the rows the register list
 * would show the caller (same filters, same region scope); the whitelist is the register's number fields, 422 /cols
 * otherwise.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const KEY = 'lessons_learned';
const TAG = `tot${Date.now().toString(36)}`;
const NUM = `${TAG}_num`;
const TEXT = `${TAG}_text`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  await db.query(`INSERT INTO register_fields (register_key, code, label_en, field_type, sort_order) VALUES ($1, $2, 'Totals probe', 'number', 996), ($1, $3, 'Totals text', 'text', 997)`, [KEY, NUM, TEXT]);
  await db.query(`SET session_replication_role = replica`); // bulk fixture: no row triggers
  // 12 global records: values 1..12 (sum 78, avg 6.5), one of them blank
  await db.query(
    `INSERT INTO register_records (entity_id, register_key, is_global, state, levels_required, data, created_at, updated_at)
     SELECT gen_random_uuid(), $1, true, 'entry', 3,
       jsonb_build_object('title', $2::text || '-' || g, $3::text, CASE WHEN g <= 11 THEN g ELSE NULL END, $4::text, 'x'),
       now() - (g || ' seconds')::interval, now() FROM generate_series(1, 12) g`,
    [KEY, TAG, NUM, TEXT],
  );
  // region-scoped records: region 1 (10, 20), region 2 (40, 80)
  await db.query(
    `INSERT INTO register_records (entity_id, register_key, is_global, region_id, site_id, state, levels_required, data, created_at, updated_at)
     SELECT gen_random_uuid(), $1, false, reg, gen_random_uuid(), 'entry', 3, jsonb_build_object('title', $2::text || '-r' || reg || '-' || g, $3::text, val, $4::text, 'x'), now(), now()
     FROM (SELECT 1 AS reg, 10 AS val, 1 AS g UNION ALL SELECT 1, 20, 2 UNION ALL SELECT 2, 40, 1 UNION ALL SELECT 2, 80, 2) x`,
    [KEY, TAG, NUM, TEXT],
  );
  await db.query(`SET session_replication_role = DEFAULT`);
}, 120000);
afterAll(async () => {
  await db.query(`SET session_replication_role = replica`);
  await db.query(`DELETE FROM register_records WHERE register_key = $1 AND data ->> 'title' LIKE $2`, [KEY, `${TAG}%`]);
  await db.query(`DELETE FROM register_fields WHERE register_key = $1 AND code IN ($2, $3)`, [KEY, NUM, TEXT]);
  await db.query(`SET session_replication_role = DEFAULT`);
  await app.close();
  await db.end();
});

type TotalsBody = { cols: Record<string, { count: number; sum: number | null; avg: number | null }> };
const get = (a: Actor, cols: string, qs = '') => a.api.call('get', `/registers/${KEY}/records/totals?cols=${cols}&q=${TAG}${qs}`);

describe('register record totals (0.15.1376)', () => {
  it('sums, averages and counts the numeric cells over the filtered rows', async () => {
    const res = await get(admin, NUM);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const t = (res.body as TotalsBody).cols[NUM]!;
    // 11 filled globals (1..11) + the region rows 10, 20, 40, 80
    expect(t.count).toBe(15);
    expect(t.sum).toBe(66 + 150);
    expect(t.avg).toBeCloseTo(216 / 15, 6);
  });

  it('respects the list filters', async () => {
    const res = await get(admin, NUM, '&state=approved');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body as TotalsBody).cols[NUM]).toEqual({ count: 0, sum: null, avg: null });
  });

  it('refuses a text field, an unknown code and a missing cols', async () => {
    for (const [cols, note] of [[TEXT, 'a text field'], ['not_a_field', 'an unknown code'], ['', 'no cols']] as const) {
      const res = await get(admin, cols);
      expect(res.status, `${note}: ${JSON.stringify(res.body)}`).toBe(422);
      expect(JSON.stringify(res.body)).toContain('/cols');
    }
  });

  it('a region-limited caller totals only the rows they may read', async () => {
    const limited = await actor(app, db, { grants: [[KEY, 'view']], regions: [1] });
    const res = await get(limited, NUM, '-r');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body as TotalsBody).cols[NUM]).toEqual({ count: 2, sum: 30, avg: 15 });
  });
});
