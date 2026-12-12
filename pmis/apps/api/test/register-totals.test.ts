import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Team, team, withHolders } from './reg-helpers';
import { Actor, actor } from './wf-helpers';

/**
 * G3-2 (0.15.10183): GET /registers/:key/records/totals — the totals of the numeric columns, computed server-side over the permitted,
 * filtered, latest-version records (the same rows the list shows, recordConds), all five functions (count/sum/avg/min/max) in one SQL pass
 * per column. count counts filled numeric values only; sum of no values is 0; avg/min/max of no values are null. No new permission: the
 * caller needs `view` on the register's module, and a record in a region the caller cannot see is not counted. Derived columns are refused
 * (their values are not stored). P3-1: the same generic endpoint totals the PMO registers (risks: probability and impact).
 *
 * The totals are always read through the `q` search with a run-unique tag: test files run in parallel on one shared database, so an
 * unfiltered count would also see the records the other files create.
 */
let app: NestExpressApplication;
let db: PgClient;
let t: Team;
let t6: Team;
let rt: Team;
let pt: Team;
let plain: Actor;
const TAG = `tot${randomUUID().slice(0, 8)}`;

const totals = (api: Actor['api'], key: string, qs: string) =>
  api.call('get', `/registers/${key}/records/totals?${qs}`);

const create = async (tt: Team, data: Record<string, unknown>) => {
  const res = await withHolders(db, tt, () =>
    tt.entry.api.call('post', `/registers/${tt.key}/records`, { site_id: tt.site.id, data }),
  );
  expect(res.status).toBe(201);
  return res.body as Record<string, any>;
};

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  t = await team(app, db, 'acceptance_tests', 'acceptance_tests', 5);
  t6 = await team(app, db, 'acceptance_tests', 'acceptance_tests', 6);
  const riskMod = (await db.query(`SELECT module_key FROM register_definitions WHERE register_key = 'risks'`)).rows[0].module_key as string;
  rt = await team(app, db, 'risks', riskMod, 5);
  const permitMod = (await db.query(`SELECT module_key FROM register_definitions WHERE register_key = 'permits_hse'`)).rows[0].module_key as string;
  pt = await team(app, db, 'permits_hse', permitMod, 5);
  plain = await actor(app, db, { level: 'entry', grants: [], regions: [5], modules: null });
  // region 5: measured values 10 + 20 + 30, and one record with no value at all
  for (const [n, v] of [[1, 10], [2, 20], [3, 30]] as const) {
    await create(t, { test_no: `AT-${TAG}-${n}`, test_type: 'RF', test_date: '2026-01-10', result: 'Pass', measured_value: v });
  }
  await create(t, { test_no: `AT-${TAG}-4`, test_type: 'RF', test_date: '2026-01-10', result: 'Pass' });
  // region 6, same tag, measured value 999: the region-5 caller must never see it
  await create(t6, { test_no: `AT-${TAG}-6`, test_type: 'RF', test_date: '2026-01-10', result: 'Pass', measured_value: 999 });
  // risks (P3-1): probability 2 + 4, impact 3 + 5
  await create(rt, { risk_id: `RK-${TAG}-1`, risk_statement: 'Totals smoke 1', probability: 2, impact: 3 });
  await create(rt, { risk_id: `RK-${TAG}-2`, risk_statement: 'Totals smoke 2', probability: 4, impact: 5 });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('register totals (G3-2)', () => {
  it('totals the filtered rows: count counts filled values only, sum/avg/min/max over the numbers', async () => {
    const res = await totals(t.entry.api, 'acceptance_tests', `columns=measured_value&q=AT-${TAG}`);
    expect(res.status).toBe(200);
    expect(res.body.key).toBe('acceptance_tests');
    expect(res.body.filtered).toBe(4);
    expect(res.body.columns).toEqual([{ code: 'measured_value', count: 3, sum: 60, avg: 20, min: 10, max: 30 }]);
  });

  it('a record in a region the caller cannot see is not counted (the region-6 record with value 999 shares the tag)', async () => {
    const res = await totals(t.entry.api, 'acceptance_tests', `columns=measured_value&q=AT-${TAG}`);
    expect(res.status).toBe(200);
    expect(res.body.filtered).toBe(4);
    expect(res.body.columns[0].sum).toBe(60);
  });

  it('a state filter narrows the totals; an empty set totals to count 0, sum 0, avg/min/max null', async () => {
    const res = await totals(t.entry.api, 'acceptance_tests', `columns=measured_value&q=AT-${TAG}&state=voided`);
    expect(res.status).toBe(200);
    expect(res.body.filtered).toBe(0);
    expect(res.body.columns).toEqual([{ code: 'measured_value', count: 0, sum: 0, avg: null, min: null, max: null }]);
  });

  it('without columns it totals every numeric non-derived column, in field order', async () => {
    const res = await totals(t.entry.api, 'acceptance_tests', `q=AT-${TAG}`);
    expect(res.status).toBe(200);
    expect(res.body.columns.map((c: { code: string }) => c.code)).toEqual(['measured_value', 'limit_min', 'limit_max']);
    expect(res.body.columns[0]).toEqual({ code: 'measured_value', count: 3, sum: 60, avg: 20, min: 10, max: 30 });
    expect(res.body.columns[1]).toEqual({ code: 'limit_min', count: 0, sum: 0, avg: null, min: null, max: null });
  });

  it('refuses an unknown column, a non-numeric column, a duplicated column and more than 20 columns', async () => {
    const unknown = await totals(t.entry.api, 'acceptance_tests', 'columns=nope');
    expect(unknown.status).toBe(422);
    expect(unknown.body.errors[0]).toMatchObject({ path: '/columns', code: 'unknown_column' });
    const text = await totals(t.entry.api, 'acceptance_tests', 'columns=test_no');
    expect(text.status).toBe(422);
    expect(text.body.errors[0]).toMatchObject({ path: '/columns', code: 'not_numeric' });
    const dup = await totals(t.entry.api, 'acceptance_tests', 'columns=measured_value,measured_value');
    expect(dup.status).toBe(422);
    expect(dup.body.errors[0]).toMatchObject({ path: '/columns', code: 'duplicate_column' });
    const many = await totals(t.entry.api, 'acceptance_tests', `columns=${Array.from({ length: 21 }, (_, i) => `c${i}`).join(',')}`);
    expect(many.status).toBe(422);
    expect(many.body.errors[0]).toMatchObject({ path: '/columns', code: 'too_many_columns' });
  });

  it('refuses a derived column (na_approved_by of permits_hse is derived, never stored)', async () => {
    const res = await totals(pt.entry.api, 'permits_hse', 'columns=na_approved_by');
    expect(res.status).toBe(422);
    expect(res.body.errors[0]).toMatchObject({ path: '/columns', code: 'derived_column' });
  });

  it('a caller without view on the module is refused (403), and an unknown register is 404', async () => {
    const denied = await totals(plain.api, 'acceptance_tests', 'columns=measured_value');
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('module_forbidden');
    const missing = await totals(t.entry.api, 'no_such_register', 'columns=measured_value');
    expect(missing.status).toBe(404);
  });

  it('P3-1: the same endpoint totals a PMO register (risks probability and impact)', async () => {
    const res = await totals(rt.entry.api, 'risks', `columns=probability,impact&q=RK-${TAG}`);
    expect(res.status).toBe(200);
    expect(res.body.key).toBe('risks');
    expect(res.body.filtered).toBe(2);
    expect(res.body.columns).toEqual([
      { code: 'probability', count: 2, sum: 6, avg: 3, min: 2, max: 4 },
      { code: 'impact', count: 2, sum: 8, avg: 4, min: 3, max: 5 },
    ]);
  });
});
