import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { G, Team, approveAll, createRec, recPath, team } from './reg-helpers';
import { actor } from './wf-helpers';

/** Migration 1139: GR-8, the Site Leases & Landlord Relations register. */
let app: NestExpressApplication;
let db: PgClient;
let t: Team;

const OK = { row_kind: "Lease", lease_status: "Active" };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  t = await team(app, db, 'site_leases', 'site_leases', 5);
});
afterAll(async () => {
  await db.end();
});

describe('site_leases register', () => {
  it('is listed with two levels, its fields and the template', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const res = await api.call('get', '/registers');
    expect(res.status).toBe(200);
    const def = (res.body.items as { register_key: string; approval_levels: number; fields: { code: string }[] }[]).find((r) => r.register_key === 'site_leases');
    expect(def?.approval_levels).toBe(2);
    expect(def?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(['row_kind', 'landlord_name', 'lease_status', 'lease_start']));
    const tpl = await db.query(`SELECT 1 FROM template_definitions WHERE template_id = 'TPL-SITE-LEASES' AND register_key = 'site_leases'`);
    expect(tpl.rowCount).toBe(1);
  });

  it('seeds no matrix holder and is a part of the data reset', async () => {
    const holders = await db.query(`SELECT count(*)::int AS n FROM matrix_cells WHERE register_key = 'site_leases' AND region_id IS NULL`);
    expect(holders.rows[0].n).toBe(0);
    const part = await db.query(`SELECT 1 FROM data_reset_parts() p WHERE p.code = 'site_leases'`);
    expect(part.rowCount).toBe(1);
  });

  it('runs entry to approval', async () => {
    const rec = await createRec(t, OK);
    expect(rec.state).toBe('entry');
    expect((await approveAll(t, rec.id, rec.version)).state).toBe('approved');
  });

  it('refuses a caller without the module grant', async () => {
    const a = await actor(app, db, { grants: G('sites', 'view'), regions: [5], modules: null });
    expect((await a.api.call('get', recPath('site_leases'))).status).toBe(403);
  });
});
