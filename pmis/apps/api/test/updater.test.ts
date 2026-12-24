import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * On-prem pull updater (999673): mode off by default (no command queues),
 * settings write through the settings-engine door with step-up, the host
 * token is shown once and only its hash is stored, and the host claim/report
 * doors refuse a wrong token and complete a queued command with the right one.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
const REASON = 'Enable manual signed updates from the vendor feed';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = '"off"'::jsonb WHERE key = 'updater.mode'`);
  await db.query(`UPDATE updater_host SET token_hash = NULL WHERE id = 1`);
  await db.query(`DELETE FROM updater_runs WHERE command_id IN (SELECT id FROM updater_commands WHERE reason = $1)`, [REASON]);
  await db.query(`DELETE FROM updater_commands WHERE reason = $1`, [REASON]);
  await db.end();
  await app.close();
});

describe('updater settings and commands', () => {
  it('is off by default and refuses commands while off; plain users see nothing', async () => {
    const r = await admin.api.call('get', '/settings/updater');
    expect(r.status).toBe(200);
    expect(r.body.settings.mode).toBe('off');
    expect(r.body.settings.require_backup).toBe(true);
    expect(r.body.settings.airgapped).toBe(false);
    expect((await plain.api.call('get', '/settings/updater')).status).toBe(403);
    const cmd = await admin.api.call('post', '/settings/updater/commands', { kind: 'check', reason: REASON });
    expect(cmd.status).toBe(409);
  });

  it('saves settings through the engine door, queues a command, host claims and reports it', async () => {
    const save = await admin.api.call('put', '/settings/updater/settings', {
      reason: REASON,
      settings: { mode: 'manual', feed_url: 'https://updates.example.test/feed', airgapped: true },
    });
    expect(save.status).toBe(200);
    expect(save.body.settings.mode).toBe('manual');

    const rotate = await admin.api.call('post', '/settings/updater/host-token', { reason: REASON });
    expect(rotate.status).toBe(200);
    const token = rotate.body.token as string;
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    const stored = await db.query(`SELECT token_hash FROM updater_host WHERE id = 1`);
    expect(stored.rows[0].token_hash).not.toBe(token);
    expect(stored.rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);

    const cmd = await admin.api.call('post', '/settings/updater/commands', { kind: 'check', reason: REASON });
    expect(cmd.status).toBe(201);
    expect(cmd.body.status).toBe('pending');

    const wrong = await plain.api.call('post', '/settings/updater/host/claims', {}, { Authorization: 'Bearer wrong-token' });
    expect([401, 403]).toContain(wrong.status);

    const claim = await plain.api.call('post', '/settings/updater/host/claims', {}, { Authorization: `Bearer ${token}` });
    expect(claim.status).toBe(200);
    expect(claim.body.command.id).toBe(cmd.body.id);
    expect(claim.body.settings.mode).toBe('manual');

    const report = await plain.api.call('post', '/settings/updater/host/reports',
      { command_id: cmd.body.id, status: 'available', result: { version: '1.2.0' } },
      { Authorization: `Bearer ${token}` });
    expect(report.status).toBe(200);
    expect(report.body.status).toBe('available');

    const state = await admin.api.call('get', '/settings/updater');
    expect(state.body.runs[0]).toMatchObject({ status: 'available', version: '1.2.0' });
  });
});
