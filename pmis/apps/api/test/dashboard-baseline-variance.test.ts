import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, makeSite, makeTask, type Actor, type Site } from './wf-helpers';

let app: NestExpressApplication;
let db: Client;
let reader: Actor;
let hiddenReader: Actor;
let site: Site;
let hiddenSite: Site;
let version: number;
let id: string;
const path = '/dashboard/baseline-variance';
beforeAll(async () => {
  app = await startApp(); db = await superDb();
  reader = await actor(app, db, { regions: [1], grants: [['dashboard', 'view'], ['sites', 'view']] });
  hiddenReader = await actor(app, db, { regions: [5], grants: [['dashboard', 'view']] });
  site = await makeSite(db, 1); hiddenSite = await makeSite(db, 5);
  version = 1400000000 + Math.floor(Math.random() * 100000000);
  id = (await db.query(`INSERT INTO baseline_versions (version, label) VALUES ($1, 'R2-2 snapshot') RETURNING id`, [version])).rows[0].id;
  for (const s of [site, hiddenSite]) await db.query(`INSERT INTO baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date)
    VALUES ($1, $2, $3, 'MS1', '2026-01-01')`, [id, s.id, s.region]);
  await db.query(`UPDATE baseline_versions SET status = 'approved', approved_at = now() WHERE id = $1`, [id]);
  await makeTask(db, site, 'MS1', 'approved', { actualDate: '2026-01-06' });
});
afterAll(async () => { await db.end(); await app.close(); });

describe('R2-2 snapshot and scoped variance', () => {
  it('uses approval-time dates, preserves the snapshot after edits and supersession, and never mixes versions', async () => {
    await db.query(`DELETE FROM baseline_entries WHERE version_id = $1`, [id]);
    await db.query(`UPDATE baseline_versions SET status = 'superseded' WHERE id = $1`, [id]);
    const r = await reader.api.call('get', `${path}?baseline_version=${version}&ref_date=2026-02-01`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.baseline).toMatchObject({ id, version, source: 'approval' });
    expect(r.body.groups).toHaveLength(1);
    expect(r.body.groups[0]).toMatchObject({ group_key: '1', units: 1, achieved: 1 });
    const wd = (await db.query(`SELECT cal_workdays_between('2026-01-01', '2026-01-06') AS n`)).rows[0].n;
    expect(r.body.groups[0].milestones[0].avg_variance_wd).toBe(Number(wd));
    expect(r.body.versions.some((v: { version: number }) => v.version === version)).toBe(true);
  });
  it('treats actual dates after ref_date as still open and paginates the exact overdue sites', async () => {
    const r = await reader.api.call('get', `${path}?baseline_version=${version}&ref_date=2026-01-03&group_key=1&milestone_code=MS1`);
    expect(r.status).toBe(200);
    expect(r.body.groups[0]).toMatchObject({ achieved: 0, overdue_open: 1 });
    expect(r.body.drilldown).toMatchObject({ total: 1, page: 1, page_size: 50 });
    expect(r.body.drilldown.items).toEqual([expect.objectContaining({ site_id: site.id, baseline_date: '2026-01-01' })]);
    const second = await reader.api.call('get', `${path}?baseline_version=${version}&ref_date=2026-01-03&group_key=1&milestone_code=MS1&page=2`);
    expect(second.body.drilldown.total).toBe(1); expect(second.body.drilldown.items).toEqual([]);
    const other = await hiddenReader.api.call('get', `${path}?baseline_version=${version}&ref_date=2026-01-03&group_key=1&milestone_code=MS1`);
    expect(other.status).toBe(200); expect(other.body.drilldown.items).toEqual([]);
    expect(other.body.groups.every((g: { group_key: string }) => g.group_key === '5')).toBe(true);
  });
  it('supports contractor grouping and does not leak hidden-region rows through explicit filters', async () => {
    const r = await reader.api.call('get', `${path}?baseline_version=${version}&group=contractor&ref_date=2026-01-03`);
    expect(r.status).toBe(200); expect(r.body.groups[0]).toMatchObject({ group_key: '', units: 1 });
    const hidden = await reader.api.call('get', `${path}?baseline_version=${version}&region_id=5`);
    expect(hidden.status).toBe(404);
  });
  it('rejects direct writes to frozen dates and captures even an empty version only once', async () => {
    await expect(db.query(`UPDATE baseline_variance_snapshots SET baseline_date='2030-01-01' WHERE version_id=$1`, [id])).rejects.toThrow('immutable');
    await expect(db.query(`INSERT INTO baseline_variance_snapshots(version_id,site_id,region_id,milestone_code,baseline_date,source)
      VALUES ($1,$2,1,'MS2','2030-01-01','approval')`, [id,site.id])).rejects.toThrow('immutable');
    const empty = (await db.query(`INSERT INTO baseline_versions(version,label,status,approved_at) VALUES ($1,'empty','approved',now()) RETURNING id,variance_captured_at`, [version+3])).rows[0];
    await db.query(`INSERT INTO baseline_entries(version_id,site_id,region_id,milestone_code,baseline_date) VALUES ($1,$2,1,'MS1','2030-01-01')`, [empty.id,site.id]);
    await db.query(`UPDATE baseline_versions SET label='still empty', status='approved' WHERE id=$1`,[empty.id]);
    expect((await db.query(`SELECT count(*)::int AS n FROM baseline_variance_snapshots WHERE version_id=$1`,[empty.id])).rows[0].n).toBe(0);
  });
  it('classifies snapshot rows for reset with only the required grants', async () => {
    const plan = await db.query(`SELECT action, part FROM data_reset_plan() WHERE tbl='baseline_variance_snapshots'`);
    expect(plan.rows).toEqual([{ action: 'delete', part: 'sites' }]);
    const rights = await db.query(`SELECT has_table_privilege('pmis_app','baseline_variance_snapshots','SELECT') AS read, has_table_privilege('pmis_app','baseline_variance_snapshots','INSERT') AS append, has_table_privilege('pmis_app','baseline_variance_snapshots','UPDATE') AS edit, has_table_privilege('pmis_app','baseline_variance_snapshots','DELETE') AS remove`);
    expect(rights.rows[0]).toEqual({ read: true, append: true, edit: false, remove: false });
  });
  it('never exposes drafts or accepts invalid/repeated query fields', async () => {
    const draftVersion = version + 1;
    const draft = (await db.query(`INSERT INTO baseline_versions (version, label) VALUES ($1, 'private draft') RETURNING id`, [draftVersion])).rows[0].id;
    await db.query(`INSERT INTO baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date) VALUES ($1,$2,1,'MS1','2026-01-01')`, [draft, site.id]);
    expect((await reader.api.call('get', `${path}?baseline_version=${draftVersion}`)).status).toBe(404);
    for (const query of ['group=x', 'page=0', 'baseline_version=x', 'milestone_code=MS99', 'group=region&group=contractor', 'ref_date=2026-02-30']) {
      expect((await reader.api.call('get', `${path}?${query}`)).status, query).toBe(422);
    }
    expect((await request(app.getHttpServer()).get('/api/v1/dashboard/baseline-variance')).status).toBe(401);
    const noAccess = await actor(app, db, { regions: [1], grants: [['sites', 'view']] });
    expect((await noAccess.api.call('get', path)).status).toBe(403);
  });
});
