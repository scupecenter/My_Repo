import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';
import type { Actor } from './wf-helpers';

/** 2802: the permits-card expiring window is the dashboard setting permit_expiring_days (default 14, whole 0 to 365). */
let app: NestExpressApplication;
let db: Client;
let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db, true); });
afterAll(async () => { await app?.close(); await db?.end(); });

const put = (version: number, body: Record<string, unknown>) =>
  admin.api.call('put', '/settings/dashboard').set('If-Match', `"${version}"`).send(body);

describe('dashboard setting permit_expiring_days (2802)', () => {
  it('the reader serves the key with the 14 default, the settings answer carries it', async () => {
    const r = await db.query<{ d: string }>(`SELECT dashboard_settings_json() ->> 'permit_expiring_days' AS d`);
    expect(Number(r.rows[0].d)).toBe(14);
    const cur = await admin.api.call('get', '/settings/dashboard');
    expect(cur.status, JSON.stringify(cur.body)).toBe(200);
    expect(cur.body.permit_expiring_days).toBe(14);
  });
  it('a save stores it; a save without it keeps it; a bad value is refused', async () => {
    const cur = await admin.api.call('get', '/settings/dashboard');
    const base = { targets: cur.body.targets, thresholds: cur.body.thresholds, tabs: cur.body.tabs };
    const saved = await put(cur.body.version, { ...base, permit_expiring_days: 30, reason: '2802 settings check' });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.permit_expiring_days).toBe(30);
    const kept = await put(saved.body.version, { ...base, reason: '2802 keeps the stored value' });
    expect(kept.status, JSON.stringify(kept.body)).toBe(200);
    expect(kept.body.permit_expiring_days).toBe(30);
    const bad = await put(kept.body.version, { ...base, permit_expiring_days: 400, reason: '2802 refuses over 365' });
    expect(bad.status).toBe(422);
    const back = await put(kept.body.version, { ...base, permit_expiring_days: 14, reason: '2802 back to the default' });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(back.body.permit_expiring_days).toBe(14);
  });
});
