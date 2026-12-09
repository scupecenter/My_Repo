import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/**
 * The doors of migration 9534 (B12, F9 BEI part and F11): schedule.health thresholds and the sites.rollups catalogue.
 * Defaults, validation, If-Match, audit rows, and the read side of the site cards (a register the caller cannot read is dropped).
 * The values are put back.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = '{"bei_min": 0.95, "lag_max_pct": 5, "fs_min_pct": 90, "card_enabled": false}' WHERE key = 'schedule.health'`);
  await db.query(`UPDATE settings SET value = '[]' WHERE key = 'sites.rollups'`);
  await db.end();
  await app.close();
});

describe('schedule.health door', () => {
  it('reads the owner defaults and saves new thresholds with a reason, the audit row follows', async () => {
    const cur = await admin.api.call('get', '/settings/schedule-health');
    expect(cur.status).toBe(200);
    expect(cur.body).toMatchObject({ thresholds: { bei_min: 0.95, lag_max_pct: 5, fs_min_pct: 90 }, can_edit: true });
    const r = await admin.api.call('put', '/settings/schedule-health', { bei_min: 0.9, lag_max_pct: 7, fs_min_pct: 85, card_enabled: true, reason: 'Schedule health test' }, { 'If-Match': `"${cur.body.version}"` });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ thresholds: { bei_min: 0.9, lag_max_pct: 7, fs_min_pct: 85 }, version: cur.body.version + 1 });
    const row = await db.query(`SELECT value::text AS v FROM settings WHERE key = 'schedule.health'`);
    expect(JSON.parse(row.rows[0]!.v)).toEqual({ bei_min: 0.9, lag_max_pct: 7, fs_min_pct: 85, card_enabled: true });
    const audit = await db.query(`SELECT action FROM audit_log WHERE action = 'schedule_health_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows.length).toBe(1);
    const back = await admin.api.call('put', '/settings/schedule-health', { bei_min: 0.95, lag_max_pct: 5, fs_min_pct: 90, card_enabled: false, reason: 'Put back' }, { 'If-Match': `"${r.body.version}"` });
    expect(back.status).toBe(200);
  });
  it('refuses an out-of-range threshold, a short reason and a stale version', async () => {
    const cur = (await admin.api.call('get', '/settings/schedule-health')).body;
    expect((await admin.api.call('put', '/settings/schedule-health', { bei_min: 1.2, lag_max_pct: 5, fs_min_pct: 90, card_enabled: true, reason: 'Range test' }, { 'If-Match': `"${cur.version}"` })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/schedule-health', { bei_min: 0.9, lag_max_pct: 5, fs_min_pct: 90, card_enabled: true, reason: 'no' }, { 'If-Match': `"${cur.version}"` })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/schedule-health', { bei_min: 0.9, lag_max_pct: 5, fs_min_pct: 90, card_enabled: true, reason: 'Stale test' }, { 'If-Match': `"${cur.version - 1}"` })).status).toBe(412);
  });
});

describe('sites.rollups door', () => {
  it('saves a catalogue entry and the site page computes it', async () => {
    const reg = await db.query(`SELECT d.register_key, d.module_key FROM register_definitions d WHERE d.is_active ORDER BY d.sort_order LIMIT 1`);
    expect(reg.rows.length).toBe(1);
    const key = reg.rows[0]!.register_key as string;
    const cur = (await admin.api.call('get', '/settings/site-rollups')).body;
    expect(cur.entries).toEqual([]);
    const entries = [{ key: 'rec_count', register_key: key, label_en: 'Records', label_ar: 'السجلات', kind: 'count' }];
    const r = await admin.api.call('put', '/settings/site-rollups', { entries, reason: 'Rollups test' }, { 'If-Match': `"${cur.version}"` });
    expect(r.status).toBe(200);
    expect(r.body.entries).toHaveLength(1);
    const audit = await db.query(`SELECT action FROM audit_log WHERE action = 'site_rollups_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows.length).toBe(1);
    const site = await db.query(`SELECT id FROM sites ORDER BY created_at LIMIT 1`);
    if (site.rows.length > 0) {
      const cards = await admin.api.call('get', `/sites/${site.rows[0]!.id}/rollups`);
      expect(cards.status).toBe(200);
      expect(cards.body.entries.map((e: { key: string }) => e.key)).toEqual(['rec_count']);
    }
  });
  it('refuses an unknown register and a non-numeric sum field', async () => {
    const cur = (await admin.api.call('get', '/settings/site-rollups')).body;
    const bad = [{ key: 'bad', register_key: 'no_such_register', label_en: 'X', label_ar: 'X', kind: 'count' }];
    expect((await admin.api.call('put', '/settings/site-rollups', { entries: bad, reason: 'Bad register test' }, { 'If-Match': `"${cur.version}"` })).status).toBe(422);
    const num = await db.query(`SELECT f.register_key, f.code FROM register_fields f WHERE f.is_active AND f.field_type NOT IN ('number', 'currency', 'percentage') LIMIT 1`);
    if (num.rows.length > 0) {
      const bad2 = [{ key: 'bad2', register_key: num.rows[0]!.register_key, label_en: 'X', label_ar: 'X', kind: 'sum', field: num.rows[0]!.code }];
      expect((await admin.api.call('put', '/settings/site-rollups', { entries: bad2, reason: 'Bad field test' }, { 'If-Match': `"${cur.version}"` })).status).toBe(422);
    }
  });
});

describe('schedule health figures', () => {
  it('answers the metrics and warnings shape', async () => {
    const r = await admin.api.call('get', '/dashboard/schedule-health');
    expect(r.status).toBe(200);
    expect(r.body.thresholds).toMatchObject({ bei_min: 0.95, lag_max_pct: 5, fs_min_pct: 90 });
    expect(r.body.scope).toHaveProperty('tasks_baseline_due');
    expect(r.body.metrics).toHaveProperty('bei');
    expect(Array.isArray(r.body.warnings)).toBe(true);
  });
});
