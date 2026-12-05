import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { type Actor, makeSite, plainAdmin, type Site } from './wf-helpers';

/** Migration 4156 (records review 2026-12-05, G-B17): contract_boq.warehouse_item_id is a declared link, and the Related
 * panel shows the company a record names (record column external_party_id or a supplier_party_id field) with a link to the company page. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let site: Site;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  site = await makeSite(db, 3, { prefix: 'GB17' });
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

describe('column and party links on the link surface (4156)', () => {
  it('declares contract_boq.warehouse_item_id -> warehouse (enforce off)', async () => {
    const l = await db.query(`SELECT target_register, enforce FROM register_links WHERE register_key = 'contract_boq' AND field_code = 'warehouse_item_id'`);
    expect(l.rows.length).toBe(1);
    expect(l.rows[0]).toMatchObject({ target_register: 'warehouse', enforce: false });
  });
  it('shows the named company on the record Related panel', async () => {
    const party = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', true) RETURNING id`, [`GB17 ${Date.now()}`])).rows[0];
    const pr = (
      await db.query(
        `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, levels_required, data, custom, external_party_id, created_by, level_opened_at)
         VALUES (gen_random_uuid(), 'procurement', 'order', $1, 3, false, true, 'approved', 1, '{}'::jsonb, '{}'::jsonb, $2, $3, now()) RETURNING entity_id`,
        [site.id, party.id, admin.user.id],
      )
    ).rows[0];
    const groups = (await db.query(`SELECT record_related('procurement', $1::uuid) AS r`, [pr.entity_id])).rows[0].r as {
      direction: string; register_key: string; field: string; items: { entity_id: string; title: string; href?: string }[];
    }[];
    const g = groups.find((x) => x.register_key === 'company' && x.field === 'external_party_id');
    expect(g).toBeTruthy();
    expect(g!.items[0].entity_id).toBe(party.id);
    expect(g!.items[0].href).toBe(`/companies/${party.id}`);
  });
});
