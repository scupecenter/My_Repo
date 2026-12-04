import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/** Migration 7213, SC-26 and SC-27: the partner scorecard and per-milestone bars. */
let app: NestExpressApplication;
let db: PgClient;
let view: Actor;
let noGrant: Actor;
const tag = `PS${Date.now() % 100000}`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await plainAdmin(app, db);
  view = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [1], modules: null });
  noGrant = await actor(app, db, { level: 'view', grants: G('warehouse', 'view'), regions: [1], modules: null });
  const site = await db.query(
    `INSERT INTO sites (site_code, name, region_id, workflow_version_id, updated_at)
     SELECT $1, 'partners test', 1, id, now() FROM workflow_definitions WHERE version = 1 RETURNING id`, [`${tag}-S1`]);
  const party = await db.query(`INSERT INTO external_parties (name, type) VALUES ($1, 'cw_contractor') RETURNING id`, [`${tag} Contractor`]);
  const td = await db.query(`SELECT td.id FROM task_definitions td JOIN stage_definitions sd ON sd.id = td.stage_id WHERE td.is_active AND td.is_milestone_task AND sd.stream_code = 'CW' ORDER BY sd.seq LIMIT 1`);
  for (const [code, vals, d0] of [['B2', {}, 40], ['B13', { snags_found: 'Yes' }, 4]] as [string, object, number][]) {
    const x = await db.query(`SELECT td.id FROM task_definitions td WHERE td.code = $1 AND td.is_active LIMIT 1`, [code]);
    await db.query(
      `INSERT INTO task_instances (site_id, region_id, task_def_id, external_party_id, state, actual_date, values, updated_at) VALUES ($1, 1, $2, $3, 'approved', current_date - $4::int, $5::jsonb, now())`,
      [site.rows[0].id, x.rows[0].id, party.rows[0].id, d0, JSON.stringify(vals)]);
  }
  await db.query(
    `INSERT INTO task_instances (site_id, region_id, task_def_id, external_party_id, state, actual_date, updated_at) VALUES ($1, 1, $2, $3, 'approved', current_date - 3, now())`, [site.rows[0].id, td.rows[0].id, party.rows[0].id]);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('Partners scorecard (SC-26, SC-27)', () => {
  it('lists the contractor with its site, counts and per-milestone bars', async () => {
    const res = await view.api.call('get', '/dashboard/partners');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const p = (res.body.items as Record<string, unknown>[]).find((i) => i.name === `${tag} Contractor`)!;
    expect(p).toBeTruthy();
    expect(p.stream).toBe('CW');
    expect(p.sites).toBe(1);
    expect(p.applicable).toBeGreaterThan(0);
    expect((p.milestones as unknown[]).length).toBeGreaterThan(0);
    expect(p).toHaveProperty('open_issues');
    expect(p.snags_pct).toBe(100);
    expect(p.median_cw_wd).toBeGreaterThan(10);
    expect(p.median_mos_onair_wd).toBeNull();
    expect(p).toHaveProperty('sub_applicable');
  });
  it('needs the dashboard view grant', async () => {
    expect((await noGrant.api.call('get', '/dashboard/partners')).status).toBe(403);
  });
});
