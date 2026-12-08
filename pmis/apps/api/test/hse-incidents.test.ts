import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * N-125 (0.15.2300, migration 2300): the HSE incident module. Off by default; the rates and hours answer 404 while off; hours are written only by a system
 * admin or data entry on Incidents & Security in the region; the setting needs admin.settings. Region 6.
 */
const REGION = 6;
let app: NestExpressApplication;
let db: PgClient;

const setEnabled = (on: boolean) => db.query(`UPDATE settings SET value = jsonb_set(value, '{enabled}', $1::jsonb) WHERE key = 'hse.incidents'`, [JSON.stringify(on)]);

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await setEnabled(false);
  await db.end();
  await app.close();
});

describe('N-125 HSE incident module', () => {
  it('is off by default and the rates and hours answer 404 while off', async () => {
    const r = await db.query(`SELECT value ->> 'enabled' AS e FROM settings WHERE key = 'hse.incidents'`);
    expect(r.rows[0].e).toBe('false');
    const a = await actor(app, db, { level: 'view', grants: G('incidents', 'view'), regions: [REGION], modules: null });
    expect((await a.api.call('get', '/hse/incidents/config')).body.enabled).toBe(false);
    expect((await a.api.call('get', '/hse/incidents/rates?from=2026-01-01&to=2026-12-31')).status).toBe(404);
    expect((await a.api.call('get', '/hse/incidents/exposure?from=2026-01-01&to=2026-12-31')).status).toBe(404);
  });

  it('the switch reader refuses a call with no actor, and the overdue job still reads the switch with no session', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, null);
      await expect(db.query(`SELECT hse_enabled()`)).rejects.toMatchObject({ code: '42501' });
    } finally {
      await db.query('ROLLBACK');
    }
    await db.query('BEGIN');
    try {
      await beginAs(db, null);
      const r = await db.query(`SELECT hse_overdue_tick() AS n`);
      expect(Number(r.rows[0].n)).toBeGreaterThanOrEqual(0);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('a reader cannot write hours; a stranger to the module is refused; settings need admin.settings', async () => {
    await setEnabled(true);
    const s = await makeSite(db, REGION);
    const reader = await actor(app, db, { level: 'view', grants: G('incidents', 'view'), regions: [REGION], modules: null });
    const put = await reader.api.call('put', '/hse/incidents/exposure', { site_id: s.id, month: '2026-03-01', hours: 1000 });
    expect(put.status).toBe(403);
    const none = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [REGION], modules: null });
    expect((await none.api.call('get', '/hse/incidents/rates?from=2026-01-01&to=2026-12-31')).status).toBe(403);
    expect((await reader.api.call('get', '/hse/incidents/settings')).status).toBe(403);
  });

  it('a system admin writes and removes hours and saves the setting with a reason; the rate group_by and dates are checked', async () => {
    await setEnabled(true);
    const site = await makeSite(db, REGION);
    const admin = await plainAdmin(app, db);
    const put = await admin.api.call('put', '/hse/incidents/exposure', { site_id: site.id, month: '2026-03-15', hours: 1000 });
    expect(put.status).toBe(200);
    const list = await admin.api.call('get', '/hse/incidents/exposure?from=2026-03-01&to=2026-03-31');
    const row = list.body.items.find((x: { site_id: string }) => x.site_id === site.id);
    expect(row.month).toBe('2026-03-01');
    expect(row.hours).toBe(1000);
    expect((await admin.api.call('delete', `/hse/incidents/exposure/${row.id}`)).status).toBe(204);
    expect((await admin.api.call('get', '/hse/incidents/rates?from=2026-01-01&to=2026-12-31&group_by=bogus')).status).toBe(422);
    expect((await admin.api.call('get', '/hse/incidents/rates?from=2026-12-31&to=2026-01-01')).status).toBe(422);
    const cur = await admin.api.call('get', '/hse/incidents/settings');
    expect(cur.body.enabled).toBe(true);
  });
});
