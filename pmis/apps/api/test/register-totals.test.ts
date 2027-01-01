import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { PMO_LINKAGE_RISKS_CHANGE, Team, team, withHolders } from './reg-helpers';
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

// risks/change_control are global registers: no site (site_id is refused not_site_scoped) and
// their holders sit in the global Matrix cell (region NULL), not a region cell.
const globalCell = async (key: string, level: number, userId: string) => {
  await db.query('DELETE FROM matrix_cells WHERE register_key = $1 AND level = $2 AND region_id IS NULL', [key, level]);
  const c = await db.query(
    `INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ($1, $2, 'any_one'::"MatrixRule", NULL, true, now()) RETURNING id`,
    [key, level],
  );
  await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user'::"AssigneeKind", $2)`, [c.rows[0].id, userId]);
};
const withGlobalHolders = async (tt: Team, fn: () => Promise<any>) => {
  let res: any;
  for (let i = 0; i < 6; i++) {
    await globalCell(tt.key, 1, tt.entry.user.id);
    await globalCell(tt.key, 2, tt.review.user.id);
    await globalCell(tt.key, 3, tt.approve.user.id);
    res = await fn();
    if (res.status !== 403 || res.body?.code !== 'not_eligible_holder') return res;
  }
  return res;
};

const create = async (tt: Team, data: Record<string, unknown>) => {
  // risks/change_control carry the mandatory PMO linkage (12610) on every record.
  const global = tt.key === 'risks' || tt.key === 'change_control';
  const full = global
    ? { ...PMO_LINKAGE_RISKS_CHANGE, responsible_user: tt.entry.user.id, ...data }
    : data;
  const body = global ? { data: full } : { site_id: tt.site.id, data: full };
  const call = () => tt.entry.api.call('post', `/registers/${tt.key}/records`, body);
  const res = global ? await withGlobalHolders(tt, call) : await withHolders(db, tt, call);
  if (res.status !== 201) throw new Error(`create ${tt.key} failed: ${res.status} ${JSON.stringify(res.body)}`);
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
    expect(res.body.columns.map((c: { code: string }) => c.code)).toEqual(['measured_value', 'limit_min', 'limit_max', 'accepted_amount']);
    expect(res.body.columns[0]).toEqual({ code: 'measured_value', count: 3, sum: 60, avg: 20, min: 10, max: 30 });
    expect(res.body.columns[1]).toEqual({ code: 'limit_min', count: 0, sum: 0, avg: null, min: null, max: null });
    // SEC-VIDEO14-P4: accepted_amount is a stored numeric field (not derived), so it totals too; no seeded record fills it.
    expect(res.body.columns[3]).toEqual({ code: 'accepted_amount', count: 0, sum: 0, avg: null, min: null, max: null });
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
