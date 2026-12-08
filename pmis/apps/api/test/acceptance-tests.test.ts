import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { G, Team, approveAll, createRec, recPath, team } from './reg-helpers';
import { actor } from './wf-helpers';

/** Migration 1131: G-2, the Acceptance Tests & Commissioning register. */
let app: NestExpressApplication;
let db: PgClient;
let t: Team;

const OK = { test_no: "AT-001", test_type: "RF", test_date: "2026-01-10", result: "Pass" };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  t = await team(app, db, 'acceptance_tests', 'acceptance_tests', 5);
});
afterAll(async () => {
  await db.end();
});

describe('acceptance_tests register', () => {
  it('is listed with two levels, its fields and the template', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const res = await api.call('get', '/registers');
    expect(res.status).toBe(200);
    const def = (res.body.items as { register_key: string; approval_levels: number; fields: { code: string }[] }[]).find((r) => r.register_key === 'acceptance_tests');
    expect(def?.approval_levels).toBe(2);
    expect(def?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(['test_no', 'test_type', 'test_date', 'sector']));
    const tpl = await db.query(`SELECT 1 FROM template_definitions WHERE template_id = 'TPL-ACCEPTANCE-TESTS' AND register_key = 'acceptance_tests'`);
    expect(tpl.rowCount).toBe(1);
  });

  it('seeds no matrix holder and is a part of the data reset', async () => {
    const holders = await db.query(`SELECT count(*)::int AS n FROM matrix_cells WHERE register_key = 'acceptance_tests' AND region_id IS NULL`);
    expect(holders.rows[0].n).toBe(0);
    const part = await db.query(`SELECT 1 FROM data_reset_parts() p WHERE p.code = 'acceptance_tests'`);
    expect(part.rowCount).toBe(1);
  });

  it('runs entry to approval', async () => {
    const rec = await createRec(t, OK);
    expect(rec.state).toBe('entry');
    expect((await approveAll(t, rec.id, rec.version)).state).toBe('approved');
  });

  it('refuses a caller without the module grant', async () => {
    const a = await actor(app, db, { grants: G('sites', 'view'), regions: [5], modules: null });
    expect((await a.api.call('get', recPath('acceptance_tests'))).status).toBe(403);
  });
  it('migration 1422: acc_refresh_site is the only new grant, and it refuses a call with no signed-in actor', async () => {
    const g = await db.query(`SELECT has_function_privilege('pmis_app', 'acc_refresh_site(uuid)', 'EXECUTE') AS wrapper,
      has_function_privilege('pmis_app', 'calc_refresh_site(uuid)', 'EXECUTE') AS core,
      has_function_privilege('public', 'acc_refresh_site(uuid)', 'EXECUTE') AS pub`);
    expect(g.rows[0]).toEqual({ wrapper: true, core: false, pub: false });
    await expect(db.query(`SELECT acc_refresh_site('00000000-0000-0000-0000-000000000000'::uuid)`)).rejects.toThrow(/no signed-in actor/);
  });
});
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { G, Team, approveAll, createRec, recPath, team } from './reg-helpers';
import { actor } from './wf-helpers';

/** Migration 1131: G-2, the Acceptance Tests & Commissioning register. */
let app: NestExpressApplication;
let db: PgClient;
let t: Team;

const OK = { test_no: "AT-001", test_type: "RF", test_date: "2026-01-10", result: "Pass" };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  t = await team(app, db, 'acceptance_tests', 'acceptance_tests', 5);
});
afterAll(async () => {
  await db.end();
});

describe('acceptance_tests register', () => {
  it('is listed with two levels, its fields and the template', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const res = await api.call('get', '/registers');
    expect(res.status).toBe(200);
    const def = (res.body.items as { register_key: string; approval_levels: number; fields: { code: string }[] }[]).find((r) => r.register_key === 'acceptance_tests');
    expect(def?.approval_levels).toBe(2);
    expect(def?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(['test_no', 'test_type', 'test_date', 'sector']));
    const tpl = await db.query(`SELECT 1 FROM template_definitions WHERE template_id = 'TPL-ACCEPTANCE-TESTS' AND register_key = 'acceptance_tests'`);
    expect(tpl.rowCount).toBe(1);
  });

  it('seeds no matrix holder and is a part of the data reset', async () => {
    const holders = await db.query(`SELECT count(*)::int AS n FROM matrix_cells WHERE register_key = 'acceptance_tests' AND region_id IS NULL`);
    expect(holders.rows[0].n).toBe(0);
    const part = await db.query(`SELECT 1 FROM data_reset_parts() p WHERE p.code = 'acceptance_tests'`);
    expect(part.rowCount).toBe(1);
  });

  it('runs entry to approval', async () => {
    const rec = await createRec(t, OK);
    expect(rec.state).toBe('entry');
    expect((await approveAll(t, rec.id, rec.version)).state).toBe('approved');
  });

  it('refuses a caller without the module grant', async () => {
    const a = await actor(app, db, { grants: G('sites', 'view'), regions: [5], modules: null });
    expect((await a.api.call('get', recPath('acceptance_tests'))).status).toBe(403);
  });
  it('migration 1422: acc_refresh_site is the only new grant, and it refuses a call with no signed-in actor', async () => {
    const g = await db.query(`SELECT has_function_privilege('sham_app', 'acc_refresh_site(uuid)', 'EXECUTE') AS wrapper,
      has_function_privilege('sham_app', 'calc_refresh_site(uuid)', 'EXECUTE') AS core,
      has_function_privilege('public', 'acc_refresh_site(uuid)', 'EXECUTE') AS pub`);
    expect(g.rows[0]).toEqual({ wrapper: true, core: false, pub: false });
    await expect(db.query(`SELECT acc_refresh_site('00000000-0000-0000-0000-000000000000'::uuid)`)).rejects.toThrow(/no signed-in actor/);
  });
});
