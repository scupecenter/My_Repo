import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

/** Item 28 option 3 (migrations 1526, 1527): POST /sites/{id}/approve-plan freezes the baseline; off by default; audited. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
let holder: Actor;
const R = 5;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view', 'edit', 'approve'), regions: [R], modules: null });
  holder = await actor(app, db, { level: 'view', grants: G('sites', 'view', 'approve_plan'), regions: [R], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('Approve plan', () => {
  it('needs the approve_plan action (403 without it), and a planned date (422 without one)', async () => {
    const site = await makeSite(db, R);
    await makeTask(db, site, 'A2');
    expect((await plain.api.call('post', `/sites/${site.id}/approve-plan`)).status).toBe(403);
    const none = await holder.api.call('post', `/sites/${site.id}/approve-plan`);
    expect(none.status).toBe(422);
  });

  it('freezes planned dates into baseline dates, stamps who and when, skips N/A tasks, and audits it', async () => {
    const site = await makeSite(db, R);
    const a = await makeTask(db, site, 'A2');
    const na = await makeTask(db, site, 'A3', 'na');
    await db.query(`UPDATE task_instances SET planned_date = '2026-12-20' WHERE id = ANY($1::uuid[])`, [[a, na]]);
    const r = await holder.api.call('post', `/sites/${site.id}/approve-plan`);
    expect(r.status).toBe(200);
    expect(r.body.plan_approved_at).toBeTruthy();
    const rows = await db.query(`SELECT id, baseline_date::text AS b FROM task_instances WHERE id = ANY($1::uuid[])`, [[a, na]]);
    const by = Object.fromEntries(rows.rows.map((x) => [x.id, x.b]));
    expect(by[a]).toBe('2026-12-20');
    expect(by[na]).toBeNull();
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'site_plan_approved' AND entity_id = $1`, [site.id]);
    expect(audit.rows[0].n).toBe(1);
    expect((await admin.api.call('post', `/sites/${site.id}/approve-plan`)).status).toBe(200);   // a System Admin may approve again (re-freeze)
  });

});
