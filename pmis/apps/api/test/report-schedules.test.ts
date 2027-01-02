import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// The helpers load the whole app module first. Loading the schedules service first enters the sites <-> registers import cycle from the wrong side
// (RegistersService is undefined when SitesService is decorated), and Nest aborts the worker at start-up (SIGABRT) instead of failing the test.
import { startApp, superDb } from './helpers';
import { ReportSchedulesService } from '../src/reports/report-schedules.service';
import { actor, plainAdmin } from './wf-helpers';

/** Contract 0.15.8402 (migration 8402): schedule a report to system users; the hourly job runs it as its owner while the unattended switch is ON. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('report schedules', () => {
  it('saves, lists and hides a schedule; refuses bad cadence, outside recipients and other people\'s schedules', async () => {
    const a = await actor(app, db, { grants: [['procurement', 'view']] });
    const b = await actor(app, db, { grants: [['procurement', 'view']] });
    const made = await a.api.call('put', '/reports/schedules', { name: 'Weekly procurement', report_key: 'procurement_status', recipients: [b.user.id], cadence: 'weekly', weekday: 1 });
    expect(made.status).toBe(200);
    expect(made.body.cadence).toBe('weekly');
    expect(Number.isNaN(Date.parse(made.body.next_due_at))).toBe(false);
    const list = await a.api.call('get', '/reports/schedules');
    expect(list.body.items.map((i: { id: string }) => i.id)).toContain(made.body.id);
    expect((await b.api.call('get', '/reports/schedules')).body.items.map((i: { id: string }) => i.id)).not.toContain(made.body.id);
    expect((await a.api.call('put', '/reports/schedules', { name: 'x', report_key: 'procurement_status', recipients: [b.user.id], cadence: 'weekly' })).status).toBe(422);
    expect((await a.api.call('put', '/reports/schedules', { name: 'x', report_key: 'procurement_status', recipients: ['00000000-0000-4000-8000-000000000000'], cadence: 'daily' })).status).toBe(422);
    expect((await a.api.call('put', '/reports/schedules', { name: 'x', report_key: 'nope', recipients: [b.user.id], cadence: 'daily' })).status).toBe(404);
    expect((await b.api.call('put', '/reports/schedules', { id: made.body.id, name: 'mine now', report_key: 'procurement_status', recipients: [a.user.id], cadence: 'daily' })).status).toBe(404);
    expect((await b.api.call('delete', `/reports/schedules/${made.body.id}`)).status).toBe(404);
    expect((await a.api.call('delete', `/reports/schedules/${made.body.id}`)).status).toBe(204);
    expect((await a.api.call('get', '/reports/schedules')).body.items.map((i: { id: string }) => i.id)).not.toContain(made.body.id);
    expect((await db.query(`SELECT removed_at FROM report_schedules WHERE id = $1`, [made.body.id])).rows[0].removed_at).not.toBeNull();   // hidden, never deleted
  });

  it('a due schedule runs as its owner only while the switch is ON, writes the delivery and its snapshot, and runs once', async () => {
    const a = await plainAdmin(app, db);
    const b = await actor(app, db, { grants: [['sites', 'view']] });
    const svc = app.get(ReportSchedulesService);
    const made = await a.api.call('put', '/reports/schedules', { name: 'Daily procurement', report_key: 'procurement_status', recipients: [b.user.id], cadence: 'daily' });
    expect(made.status).toBe(200);
    await db.query(`UPDATE report_schedules SET created_at = now() - interval '3 days' WHERE id = $1`, [made.body.id]);
    // a current record must exist so the run goes through the row view of the registers, which reads the admin flag of the actor
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, is_global, is_current, state, current_level, levels_required, level_round, created_by)
       VALUES (gen_random_uuid(), 'procurement', true, true, 'entry', 1, 3, 0, $1)`,
      [a.user.id],
    );
    await db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb WHERE key = 'export.unattended'`);
    await svc.runUnattended();
    expect((await db.query(`SELECT last_run_at FROM report_schedules WHERE id = $1`, [made.body.id])).rows[0].last_run_at).toBeNull();   // switch OFF: nothing ran
    await db.query(`UPDATE settings SET value = '{"enabled": true}'::jsonb WHERE key = 'export.unattended'`);
    expect(await svc.runUnattended()).toBeGreaterThanOrEqual(1);
    const row = (await db.query(`SELECT last_run_at, last_error, last_delivery_id FROM report_schedules WHERE id = $1`, [made.body.id])).rows[0];
    expect(row.last_error).toBeNull();
    expect(row.last_delivery_id).not.toBeNull();
    const d = await db.query(`SELECT created_by FROM report_deliveries WHERE id = $1`, [row.last_delivery_id]);
    expect(d.rows[0].created_by).toBe(a.user.id);
    expect((await db.query(`SELECT count(*)::int AS n FROM mail_outbox WHERE to_user_id = $1 AND kind = 'report_ready'`, [b.user.id])).rows[0].n).toBe(1);
    await svc.runUnattended();   // not due any more
    expect((await db.query(`SELECT count(*)::int AS n FROM report_deliveries WHERE created_by = $1`, [a.user.id])).rows[0].n).toBe(1);
    await db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb WHERE key = 'export.unattended'`);
  });
});
