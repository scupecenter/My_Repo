import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, loggedIn, makeAdmin, startApp, superDb } from './helpers';

/**
 * GR-11 (migration 1064), API side: GET /reports/data-dictionary, GET /reports/data-completeness and the stale_sites check of
 * GET /reports/data-quality return data and write nothing. Writes-nothing is proven by the settings version and the data_quality audit
 * rows (both exact: the settings suite writes inside rolled-back transactions, so nothing else commits them); the read tables use
 * before/after lower bounds only, because other HTTP suites commit their own fixture rows against the shared CI database.
 * The settings this file commits to reach the interesting paths are restored in afterAll.
 */
let app: NestExpressApplication;
let db: PgClient;
type Api = Awaited<ReturnType<typeof loggedIn>>;
let api: Api;
let original: { enabled: boolean; checks: string[]; required_site_fields: string[]; max_rows: number; stale_days: number; register_owners: Record<string, string>; stage_rules: unknown[]; version: number };

let adminId: string;
/** The doors need a signed-in actor: run each call in its own transaction as the admin and commit it (this suite commits its settings, see above). */
const asAdmin = async <T>(f: () => Promise<T>): Promise<T> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, adminId);
    const r = await f();
    await db.query('COMMIT');
    return r;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
};
const state = () => asAdmin(async () => (await db.query('SELECT data_quality_state() AS j')).rows[0].j);
const setSettings = (body: unknown, reason: string, version: number) =>
  asAdmin(() => db.query('SELECT admin_set_data_quality($1::jsonb, $2, $3::int) AS j', [JSON.stringify(body), reason, version]));
const dqAudit = async (): Promise<number> =>
  Number((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'data_quality_update' AND entity_id = 'data_quality.report'`)).rows[0].n);
const tableCount = async (t: string): Promise<number> =>
  Number((await db.query(`SELECT count(*)::bigint AS n FROM ${t}`)).rows[0].n);

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  const admin = await makeAdmin(db);
  adminId = admin.id;
  api = await loggedIn(app, admin);
  original = await state();
});
afterAll(async () => {
  const cur = await state();
  await setSettings({ enabled: original.enabled, checks: original.checks, required_site_fields: original.required_site_fields, max_rows: original.max_rows, stale_days: original.stale_days, register_owners: original.register_owners, stage_rules: original.stage_rules }, 'restore GR-11 API test settings', cur.version);
  await db.end();
});

describe('GET /reports/data-dictionary (GR-11)', () => {
  it('returns the registers with their fields and owner, and writes nothing', async () => {
    const before = { defs: await tableCount('register_definitions'), fields: await tableCount('register_fields'), version: (await state()).version, audit: await dqAudit() };
    const r = await api.call('get', '/reports/data-dictionary');
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.registers)).toBe(true);
    expect(r.body.registers.length).toBeGreaterThan(0);
    const one = r.body.registers.find((x: { fields: unknown[] }) => x.fields.length > 0) ?? r.body.registers[0];
    expect(typeof one.register_key).toBe('string');
    expect(typeof one.name_en).toBe('string');
    expect(typeof one.module_key).toBe('string');
    expect(one).toHaveProperty('owner');
    expect(Array.isArray(one.fields)).toBe(true);
    const after = { defs: await tableCount('register_definitions'), fields: await tableCount('register_fields'), version: (await state()).version, audit: await dqAudit() };
    expect(after.version).toBe(before.version);
    expect(after.audit).toBe(before.audit);
    expect(after.defs).toBeGreaterThanOrEqual(before.defs);
    expect(after.fields).toBeGreaterThanOrEqual(before.fields);
  });
});

describe('GET /reports/data-completeness (GR-11)', () => {
  it('returns the configured rules and the four breakdowns, and writes nothing', async () => {
    const f = (await db.query('SELECT register_key, code FROM register_fields WHERE is_active ORDER BY register_key, code LIMIT 1')).rows[0];
    const st = await state();
    // restore as soon as the assertions are done: the settings suite reads these defaults and can run alongside this file
    await setSettings({ stage_rules: [{ register_key: f.register_key, field_code: f.code, stage: 'entry' }] }, 'GR-11 API test: one stage rule', st.version);
    try {
      const before = { records: await tableCount('register_records'), version: (await state()).version, audit: await dqAudit() };
      const r = await api.call('get', '/reports/data-completeness');
      expect(r.status).toBe(200);
      expect(r.body.rules).toBe(1);
      for (const k of ['by_register', 'by_region', 'by_contractor', 'trend']) expect(Array.isArray(r.body[k])).toBe(true);
      for (const row of r.body.by_register) {
        expect(typeof row.register_key).toBe('string');
        expect(row.total).toBeGreaterThanOrEqual(row.complete);
      }
      const after = { records: await tableCount('register_records'), version: (await state()).version, audit: await dqAudit() };
      expect(after.version).toBe(before.version);
      expect(after.audit).toBe(before.audit);
      expect(after.records).toBeGreaterThanOrEqual(before.records);
    } finally {
      const cur = await state();
      await setSettings({ stage_rules: original.stage_rules }, 'GR-11 API test: rules back', cur.version);
    }
  });
});

describe('stale_sites check of GET /reports/data-quality (GR-11)', () => {
  it('returns the check with its rows and total, and writes nothing', async () => {
    const st = await state();
    const checks = Array.from(new Set([...st.checks, 'stale_sites']));
    await setSettings({ enabled: true, checks, stale_days: 90 }, 'GR-11 API test: stale_sites on', st.version);
    const before = { sites: await tableCount('sites'), version: (await state()).version, audit: await dqAudit() };
    const r = await api.call('get', '/reports/data-quality?check=stale_sites');
    expect(r.status).toBe(200);
    expect(r.body.enabled).toBe(true);
    expect(Array.isArray(r.body.checks)).toBe(true);
    expect(r.body.checks.length).toBe(1);
    const c = r.body.checks[0];
    expect(c.check).toBe('stale_sites');
    expect(typeof c.count).toBe('number');
    expect(typeof c.truncated).toBe('boolean');
    expect(Array.isArray(c.rows)).toBe(true);
    for (const row of c.rows) {
      expect(typeof row.site_id).toBe('string');
      expect(typeof row.site_code).toBe('string');
      expect(typeof row.days_since_change).toBe('number');
      expect(row.days_since_change).toBeGreaterThanOrEqual(90);
    }
    const after = { sites: await tableCount('sites'), version: (await state()).version, audit: await dqAudit() };
    expect(after.version).toBe(before.version);
    expect(after.audit).toBe(before.audit);
    expect(after.sites).toBe(before.sites);
  });
});
