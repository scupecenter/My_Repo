import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/**
 * Migration 4225: the warehouse register carries its movement lines as a
 * derived child_list field, and reg_data_for injects the live lines on read.
 */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL as string });
  db = await superDb();
  await db.query(`SELECT pg_advisory_lock(770101)`);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('4225 warehouse movement lines', () => {
  it('the movement_lines field exists as a derived child_list with the five columns', async () => {
    const rows = (await db.query(
      `SELECT field_type, derived, is_system, in_list, section, sort_order,
              options ->> 'max_rows' AS max_rows,
              (SELECT jsonb_agg(c ->> 'code' ORDER BY ord)
                 FROM jsonb_array_elements(options -> 'columns') WITH ORDINALITY AS a(c, ord)) AS columns
         FROM register_fields WHERE register_key = 'warehouse' AND code = 'movement_lines'`,
    )).rows as Array<{ field_type: string; derived: boolean; is_system: boolean; in_list: boolean; section: string; sort_order: number; max_rows: string; columns: string[] }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      field_type: 'child_list',
      derived: true,
      is_system: true,
      in_list: true,
      section: 'Lines',
      sort_order: 70,
      max_rows: '500',
      columns: ['item_code', 'qty', 'qty_approved', 'condition', 'serials'],
    });
  });

  it('reg_data_for returns an empty lines array for a warehouse record with no movement', async () => {
    const rows = (await db.query(
      `SELECT reg_data_for(gen_random_uuid(), 'warehouse', 'cw_dn', gen_random_uuid(), '{}'::jsonb) -> 'movement_lines' AS lines`,
    )).rows as Array<{ lines: unknown[] }>;
    expect(rows[0].lines).toEqual([]);
  });

  it('reg_data_for injects the movement lines of a warehouse record', async () => {
    const tag = `T${Date.now() % 100000}`;
    const rec = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, is_global, levels_required, data, custom, created_by, level_opened_at)
       VALUES (gen_random_uuid(), 'warehouse', 'cw_dn', true, 1, '{"doc_date": "2026-02-10"}'::jsonb, '{}'::jsonb, NULL, now())
       RETURNING id, entity_id, data`,
    )).rows[0] as { id: string; entity_id: string; data: Record<string, unknown> };
    const mv = (await db.query(
      `INSERT INTO wh_movements (entity_id, record_id, record_type, kind, status, is_global, created_by, posted_at)
       VALUES ($1, $2, 'cw_dn', 'issue', 'posted', true, NULL, now()) RETURNING id`,
      [rec.entity_id, rec.id],
    )).rows[0] as { id: string };
    const item = (await db.query(
      `INSERT INTO warehouse_items (item_code, item_group, name, unit) VALUES ($1, 'CW', $2, 'pcs') RETURNING id`,
      [`IT-${tag}`, `Outdoor cabinet ${tag}`],
    )).rows[0] as { id: string };
    const line = (await db.query(
      `INSERT INTO wh_movement_lines (movement_id, item_id, qty, qty_approved, condition, serials, sort_order)
       VALUES ($1, $2, 3, 3, 'Good', ARRAY['SN-1', 'SN-2'], 0) RETURNING id`,
      [mv.id, item.id],
    )).rows[0] as { id: string };
    const rows = (await db.query(
      `SELECT reg_data_for($1, 'warehouse', 'cw_dn', $2, $3::jsonb) -> 'movement_lines' AS lines`,
      [rec.id, rec.entity_id, JSON.stringify(rec.data)],
    )).rows as Array<{ lines: Array<Record<string, unknown>> }>;
    expect(rows[0].lines).toHaveLength(1);
    expect(rows[0].lines[0]).toMatchObject({
      id: line.id,
      item_code: `IT-${tag}`,
      qty: 3,
      qty_approved: 3,
      condition: 'Good',
      serials: 'SN-1, SN-2',
    });
  });
});
