import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { type Actor, makeSite, plainAdmin, type Site } from './wf-helpers';

/** Migration 4159 (records review 2026-12-05; G-B20, G-B21): entry-time link checks for incidents / lessons_learned /
 * contract_boq / warranty_dlp (settings row links.entry_checks, default on) and custom_validate triggers for 12 more registers. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let site: Site;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  site = await makeSite(db, 3, { prefix: 'GB20' });
});
beforeEach(async () => {
  await db.query(`SELECT set_config('app.user_id', $1, true)`, [admin.user.id]);
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('trigger coverage (4159)', () => {
  it('creates custom_validate triggers for the 12 registers that lacked one (G-B21)', async () => {
    const t = await db.query(
      `SELECT tgname FROM pg_trigger WHERE tgrelid = 'register_records'::regclass AND tgname LIKE 'custom_validate_%'`,
    );
    const names = t.rows.map((r) => r.tgname);
    for (const k of ['warehouse', 'dismantle', 'car_dispatcher', 'financial_advances', 'invoices', 'incidents', 'lessons_learned', 'deliverables', 'tools_equipment', 'daily_plan', 'contract_boq', 'warranty_dlp']) {
      expect(names).toContain(`custom_validate_${k}`);
    }
  });
  it('rejects a bogus permit link on an incident at entry and honors the settings off switch (G-B20)', async () => {
    await expect(
      db.query(
        `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, levels_required, data, custom, created_by, level_opened_at)
         VALUES (gen_random_uuid(), 'incidents', 'incident', $1, 3, false, true, 'entry', 1, '{"permit_id": "11111111-1111-1111-1111-111111111111"}'::jsonb, '{}'::jsonb, $2, now())`,
        [site.id, admin.user.id],
      ),
    ).rejects.toThrow(/validation_failed|Not a/i);
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{incidents}', 'false'::jsonb), updated_at = now() WHERE key = 'links.entry_checks'`);
    const ok = await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, levels_required, data, custom, created_by, level_opened_at)
       VALUES (gen_random_uuid(), 'incidents', 'incident', $1, 3, false, true, 'entry', 1, '{"permit_id": "11111111-1111-1111-1111-111111111111"}'::jsonb, '{}'::jsonb, $2, now()) RETURNING id`,
      [site.id, admin.user.id],
    );
    expect(ok.rows.length).toBe(1);
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{incidents}', 'true'::jsonb), updated_at = now() WHERE key = 'links.entry_checks'`);
  });
});
