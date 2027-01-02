/**
 * Migration 9974: the settings keys seeded by this carrier
 * (warehouse.po_receipt_check from 1484, warehouse.site_sign from 12233 and
 * qr_labels.trust from 12521, whose guard doors are 12522) declared in the
 * central registry with their seed defaults, owner doors, screens and
 * consumers, so completeness is empty overall; and the four Site Sign tables
 * classified delete with the warehouse part in data_reset_plan(), the
 * qr_signed_labels register classified mixed by family part, and the
 * staff_competencies register classified with the staff part in
 * data_reset_register_part(), so the data-reset coverage guard passes on a
 * dry run. The qr declaration and classification live here because 12521 and
 * 12522 sort before the settings registry (9639) in lexical migration order.
 * The dry run is global while the suite runs in parallel on one database, so
 * every register a test fixture creates must carry a part: the fixture
 * registers use custom_ keys (classified custom_registers, 0592).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin, type Actor } from './wf-helpers';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '202701021251_warehouse_registry_reset', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '202701021251_warehouse_registry_reset.sql'), 'utf8');

const LIVE: Record<string, Record<string, unknown>> = {
  'warehouse.po_receipt_check': {
    group: 'warehouse', kind: 'object', default: { version: 0, enabled: false },
    owner_door: 'admin_save_po_receipt_check', screen: '/settings/registers/receipt-check', scopes: ['global'],
  },
  'warehouse.site_sign': {
    group: 'warehouse', kind: 'object',
    owner_door: 'admin_save_site_sign_settings', screen: '/settings/registers/site-sign', scopes: ['global'],
  },
  'qr_labels.trust': {
    group: 'trust', kind: 'object',
    owner_door: 'admin_save_setting', screen: '/settings/registry', scopes: ['global'],
  },
};

type RegItem = Record<string, unknown> & {
  key: string;
  consumers: unknown[];
  editor: { label_en?: string; label_ar?: string; section?: string; control?: string };
};

describe('warehouse and qr registry and data reset (9974)', () => {
  let app: NestExpressApplication;
  let db: PgClient;
  let admin: Actor;

  beforeAll(async () => {
    app = await startApp();
    db = await superDb();
    admin = await plainAdmin(app, db);
  }, 300000);

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('migration and mirror are identical', () => {
    expect(mig).toBe(mirror);
  });

  it('the warehouse and qr keys are declared once with labels and consumers', async () => {
    const r = await admin.api.call('get', '/settings/registry');
    expect(r.status).toBe(200);
    const byKey = new Map<string, RegItem>(r.body.items.map((i: RegItem) => [i.key, i]));
    for (const [key, want] of Object.entries(LIVE)) {
      const item = byKey.get(key);
      expect(item, key).toBeTruthy();
      expect(item).toMatchObject(want);
      expect(item!.editor.label_en).toBeTruthy();
      expect(item!.editor.label_ar).toBeTruthy();
      expect(item!.editor.control).toBeTruthy();
      expect(item!.editor.section).toBeTruthy();
      expect(item!.consumers.length).toBeGreaterThan(0);
    }
  });

  it('completeness is empty overall', async () => {
    const c = await admin.api.call('get', '/settings/registry/completeness');
    expect(c.status).toBe(200);
    expect(c.body.in_settings_missing).toEqual([]);
    expect(c.body.in_scoped_missing).toEqual([]);
    expect(c.body.in_system_values_missing).toEqual([]);
    expect(c.body.rows_missing_owner).toEqual([]);
    expect(c.body.rows_missing_screen).toEqual([]);
    expect(c.body.complete).toBe(true);
  });

  it('the Site Sign tables and the qr label register are classified and the dry run passes', async () => {
    const rows = (await db.query(
      `SELECT tbl, action, part FROM data_reset_plan() WHERE tbl LIKE 'site_sign%' ORDER BY tbl`,
    )).rows;
    expect(rows).toEqual([
      { tbl: 'site_sign_claims', action: 'delete', part: 'warehouse' },
      { tbl: 'site_sign_lines', action: 'delete', part: 'warehouse' },
      { tbl: 'site_sign_links', action: 'delete', part: 'warehouse' },
      { tbl: 'site_sign_receipts', action: 'delete', part: 'warehouse' },
    ]);
    const qr = (await db.query(
      `SELECT tbl, action, part FROM data_reset_plan() WHERE tbl = 'qr_signed_labels'`,
    )).rows;
    expect(qr).toEqual([{ tbl: 'qr_signed_labels', action: 'mixed', part: '*' }]);
    const part = (await db.query(`SELECT data_reset_register_part('staff_competencies') AS part`)).rows;
    expect(part).toEqual([{ part: 'staff' }]);
    await expect(db.query('SELECT data_reset_core(false, NULL, NULL, NULL, NULL)')).resolves.toBeTruthy();
  });
});
