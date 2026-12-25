import type { NestExpressApplication } from '@nestjs/platform-express';
import { createHash } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Negative integration tests for the sole Support/Updater carrier (#4417,
 * items 118-129), folding the service-level refusals that only existed in
 * the duplicate carriers #4409/#4418: everything is off by default, plain
 * users see nothing, approve/import refuse while off, the host claim/report
 * doors refuse a wrong, missing or rotated-away token and never leak the
 * stored hash, and ticketing/break-glass refuse while switched off.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
const REASON = 'Negative tests for support and updater refusals';
const NEG_VERSION = '9.9.9-negtest';

async function resetSwitches(): Promise<void> {
  await db.query(`UPDATE settings SET value = '"off"'::jsonb WHERE key = 'updater.mode'`);
  await db.query(`UPDATE settings SET value = 'false'::jsonb WHERE key = 'updater.allow_airgapped_import'`);
  await db.query(`UPDATE settings SET value = '""'::jsonb WHERE key = 'updater.report_token_hash'`);
  await db.query(`UPDATE settings SET value = 'false'::jsonb WHERE key IN ('support.ticketing_enabled', 'support.break_glass_enabled')`);
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await resetSwitches();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await resetSwitches();
  await db.query(`DELETE FROM updater_events WHERE run_id IN (SELECT id FROM updater_runs WHERE to_version = $1)`, [NEG_VERSION]).catch(() => undefined);
  await db.query(`DELETE FROM updater_runs WHERE to_version = $1`, [NEG_VERSION]).catch(() => undefined);
  await db.end();
  await app.close();
});

describe('updater negative: off by default, admin only', () => {
  it('mode is off, no host token is set, and plain users are refused', async () => {
    const r = await admin.api.call('get', '/settings/updater');
    expect(r.status).toBe(200);
    expect(r.body.settings['updater.mode']).toBe('off');
    expect(r.body.report_token_set).toBe(false);
    expect(r.body.settings).not.toHaveProperty('updater.report_token_hash');
    expect((await plain.api.call('get', '/settings/updater')).status).toBe(403);
    expect((await plain.api.call('post', '/settings/updater/approve', { version: NEG_VERSION, reason: REASON })).status).toBe(403);
    expect((await plain.api.call('post', '/settings/updater/host-token', { reason: REASON })).status).toBe(403);
  });

  it('approve and air-gapped import refuse while switched off; http feed refuses', async () => {
    const approve = await admin.api.call('post', '/settings/updater/approve', { version: NEG_VERSION, reason: REASON });
    expect(approve.status).toBe(409);
    const imp = await admin.api.call('post', '/settings/updater/import', {
      manifest: { version: NEG_VERSION }, package_base64: Buffer.from('pkg').toString('base64'), reason: REASON,
    });
    expect(imp.status).toBe(409);
    const save = await admin.api.call('put', '/settings/updater', {
      mode: 'manual_approve', feed_url: 'http://updates.example.test/manifest.json',
      maintenance_window: { days: [], start: '01:00', end: '05:00' },
      require_backup: true, allow_airgapped_import: false, signing_public_key: '', reason: REASON,
    });
    expect(save.status).toBe(422);
    const state = await admin.api.call('get', '/settings/updater');
    expect(state.body.settings['updater.mode']).toBe('off');
  });
});

describe('updater host linking negative: claim/report token proof', () => {
  it('wrong, missing and rotated-away tokens refuse; the right token claims screen settings without the hash', async () => {
    expect((await plain.api.call('post', '/updater/claim', {}, { 'x-updater-token': 'wrong-token' })).status).toBe(403);
    expect((await plain.api.call('post', '/updater/claim', {})).status).toBe(403);

    const rotate = await admin.api.call('post', '/settings/updater/host-token', { reason: REASON });
    expect(rotate.status).toBe(201);
    const token = rotate.body.token as string;
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    const stored = await db.query(`SELECT value FROM settings WHERE key = 'updater.report_token_hash'`);
    expect(stored.rows[0].value).toBe(createHash('sha256').update(token).digest('hex'));
    expect(stored.rows[0].value).not.toBe(token);

    const claim = await plain.api.call('post', '/updater/claim', {}, { 'x-updater-token': token });
    expect(claim.status).toBe(200);
    expect(claim.body.settings.mode).toBe('off');
    expect(claim.body.settings).not.toHaveProperty('report_token_hash');
    expect(JSON.stringify(claim.body)).not.toContain(stored.rows[0].value);

    const badReport = await plain.api.call('post', '/updater/report',
      { event: 'updater.available', version: NEG_VERSION }, { 'x-updater-token': 'wrong-token' });
    expect(badReport.status).toBe(403);
    const report = await plain.api.call('post', '/updater/report',
      { event: 'updater.available', version: NEG_VERSION }, { 'x-updater-token': token });
    expect(report.status).toBe(201);

    // Rotating again revokes the previous token immediately.
    const rotate2 = await admin.api.call('post', '/settings/updater/host-token', { reason: REASON });
    expect(rotate2.status).toBe(201);
    expect(rotate2.body.token).not.toBe(token);
    expect((await plain.api.call('post', '/updater/claim', {}, { 'x-updater-token': token })).status).toBe(403);
    expect((await plain.api.call('post', '/updater/claim', {}, { 'x-updater-token': rotate2.body.token as string })).status).toBe(200);
  });
});

describe('support centre negative: ticketing and break-glass off by default', () => {
  it('no ticket can be created and break-glass refuses while switched off', async () => {
    const cfg = await plain.api.call('get', '/support-centre/config');
    expect(cfg.status).toBe(200);
    expect(cfg.body.ticketing_enabled).toBe(false);
    const created = await plain.api.call('post', '/support-centre/tickets', {
      title: 'Cannot open a site', body: 'The site page stays blank', category: 'incident', priority: 'P2',
    });
    expect(created.status).toBe(409);
    expect((await plain.api.call('get', '/settings/support-centre')).status).toBe(403);
    const bg = await admin.api.call('post', '/support-access/break-glass', {
      to_user_id: plain.user.id, rights: ['templates.edit'], hours: 1,
      ticket_ref: 'TKT-2026-0001', reason: REASON,
    });
    expect(bg.status).toBe(409);
  });

  it('diagnostics preview redacts secrets before anything is sent', async () => {
    const preview = await plain.api.call('post', '/support-centre/diagnostics/preview', {
      diagnostics: { path: '/sites', password: 'should-not-leak', note: 'Bearer abcdefgh12345678' },
    });
    expect(preview.status).toBe(200);
    expect(JSON.stringify(preview.body)).not.toContain('should-not-leak');
    expect(JSON.stringify(preview.body)).not.toContain('abcdefgh12345678');
  });
});
