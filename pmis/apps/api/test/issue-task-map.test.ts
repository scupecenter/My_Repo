import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor, makeSite, makeTask } from './wf-helpers';

/** Contract 0.15.87: the editable map task code -> issue category and reason, and the derived "stopped at" rows (read only). */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

type Item = { task_code: string; category: string | null; is_active: boolean };

describe('issue category map', () => {
  it('a caller without admin.settings view is refused', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    expect((await a.api.call('get', '/settings/issue-task-map')).status).toBe(403);
  });

  it('is seeded for every task by its group and lists them with counts', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const r = await api.call('get', '/settings/issue-task-map');
    expect(r.status).toBe(200);
    const items = r.body.items as Item[];
    expect(items.length).toBeGreaterThan(0);
    expect(r.body.counts.total).toBe(items.length);
    expect(items.find((i) => i.task_code === 'A3')?.category).toBe('Acquisition');
    expect(items.find((i) => i.task_code === 'C2')?.category).toBe('Power');
  });

  it('saves a change with a reason (audited), refuses a bad value, a short reason and an unknown task', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const ok = await api.call('put', '/settings/issue-task-map/B3', { category: 'Civil', reason: null, is_active: true, why: 'Owner check of the map' });
    expect(ok.status).toBe(200);
    expect(ok.body.category).toBe('Civil');
    const back = await api.call('put', '/settings/issue-task-map/B3', { category: 'Access', reason: 'Access or Permit', is_active: true, why: 'Back to the seed value' });
    expect(back.status).toBe(200);
    expect((await api.call('put', '/settings/issue-task-map/B3', { category: 'NoSuchCategory', why: 'Testing the refusal' })).status).toBe(422);
    expect((await api.call('put', '/settings/issue-task-map/B3', { category: 'Civil', why: 'x' })).status).toBe(422);
    expect((await api.call('put', '/settings/issue-task-map/ZZ_NOPE', { category: 'Civil', why: 'Testing the refusal' })).status).toBe(422);
    const a = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'issue_task_map_saved' AND entity_id = 'B3'`);
    expect(a.rows[0].n).toBeGreaterThanOrEqual(2);
  });
});

describe('derived stopped rows', () => {
  it('answers a list with counts and never writes a register record', async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    // only this admin's rows: other test files insert register_records into the same database in parallel, so a global count drifts
    const mine = `SELECT count(*)::int AS n FROM register_records WHERE created_by = $1`;
    const before = await db.query(mine, [admin.id]);
    const r = await api.call('get', '/issues/stopped-rows');
    expect(r.status).toBe(200);
    expect(r.body.counts.total).toBe(r.body.items.length);
    for (const i of r.body.items as Array<{ why: string }>) expect(['late', 'rejected', 'suspended', 'uplink_not_ready']).toContain(i.why);
    const after = await db.query(mine, [admin.id]);
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  it('uplink not ready (0.15.4153): one row per in-delivery site, closes when the uplink site is On-Air, writes nothing', async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    const up = await makeSite(db, 5, { prefix: 'UPL' });
    const site = await makeSite(db, 5, { prefix: 'UPS' });
    await db.query('UPDATE sites SET uplink_site = $1 WHERE id = $2', [` ${up.code.toLowerCase()} `, site.id]);
    const mine = `SELECT count(*)::int AS n FROM register_records WHERE created_by = $1`;
    const before = await db.query(mine, [admin.id]);
    const find = async () => {
      const r = await api.call('get', '/issues/stopped-rows');
      expect(r.status).toBe(200);
      return (r.body.items as Array<Record<string, unknown>>).filter((i) => i.site_code === site.code);
    };
    // the uplink site is not On-Air: one uplink row, category Telecom, reason Uplink Site Not Ready
    let rows = await find();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ why: 'uplink_not_ready', uplink_not_ready: true, uplink_site_code: up.code, category: 'Telecom', blocker_reason: 'Uplink Site Not Ready', task_code: null });
    // the uplink site reaches On-Air (MS6 approved): the row closes by itself
    await makeTask(db, up, 'MS6', 'approved');
    expect(await find()).toHaveLength(0);
    // a site that names itself or an unknown site as uplink has no row
    await db.query('UPDATE sites SET uplink_site = $1 WHERE id = $2', [site.code, site.id]);
    expect(await find()).toHaveLength(0);
    await db.query('UPDATE sites SET uplink_site = $1 WHERE id = $2', ['NO-SUCH-SITE', site.id]);
    expect(await find()).toHaveLength(0);
    // a finished site has no row, whatever its uplink
    const up2 = await makeSite(db, 5, { prefix: 'UP2' });
    await db.query('UPDATE sites SET uplink_site = $1, overall_status = $2::"OverallStatus" WHERE id = $3', [up2.code, 'completed', site.id]);
    expect(await find()).toHaveLength(0);
    // a site that is also stopped by a late task keeps one row and gains the uplink fields
    await db.query('UPDATE sites SET overall_status = $1::"OverallStatus" WHERE id = $2', ['in_progress', site.id]);
    await makeTask(db, site, 'A3', 'rejected');
    rows = await find();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ why: 'rejected', uplink_not_ready: true, uplink_site_code: up2.code });
    const after = await db.query(mine, [admin.id]);
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });
});
