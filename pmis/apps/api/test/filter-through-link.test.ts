import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb, startApp } from './helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/** Links review gap 4: a register filter catalog offers the filterable fields of the linked register (one hop), and a filter on one is accepted. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
let touched: { code: string; was: boolean } | null = null;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', modules: null, grants: [['sites', 'view'], ['approvals', 'view'], ['warehouse', 'view'], ['procurement', 'view']] });
  const f = (await db.query(`SELECT code, in_filter FROM register_fields WHERE register_key = 'procurement' AND is_active AND field_type = 'text' ORDER BY sort_order, code LIMIT 1`)).rows[0];
  if (f) {
    touched = { code: f.code as string, was: f.in_filter as boolean };
    await db.query(`UPDATE register_fields SET in_filter = true WHERE register_key = 'procurement' AND code = $1`, [f.code]);
  }
});
afterAll(async () => {
  if (touched) await db.query(`UPDATE register_fields SET in_filter = $2 WHERE register_key = 'procurement' AND code = $1`, [touched.code, touched.was]);
  await db.end();
  await app.close();
});

describe('filter through a link', () => {
  it('offers the linked register fields on warehouse and accepts a condition on one', async () => {
    expect(touched, 'procurement has a text field').not.toBeNull();
    const key = `lk_procurement_order_id__${touched!.code}`;
    const cat = await admin.api.call('get', '/views/filter-catalog?screen=register-warehouse');
    expect(cat.status, JSON.stringify(cat.body)).toBe(200);
    expect(JSON.stringify(cat.body)).toContain(`"${key}"`);
    const filter = JSON.stringify({ op: 'and', items: [{ field: key, operator: 'not_empty' }] });
    const list = await admin.api.call('get', `/registers/warehouse/records?limit=5&filter=${encodeURIComponent(filter)}`);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    for (const it of list.body.items ?? []) expect(it.register_key ?? 'warehouse').toBe('warehouse');
  });

  it('does not offer a link field on a register without that link', async () => {
    const cat = await admin.api.call('get', '/views/filter-catalog?screen=register-procurement');
    expect(cat.status).toBe(200);
    expect(JSON.stringify(cat.body)).not.toContain('"lk_procurement_order_id__');
  });

  it('offers no link field to a user who is not a System Admin', async () => {
    const cat = await plain.api.call('get', '/views/filter-catalog?screen=register-warehouse');
    expect(cat.status, JSON.stringify(cat.body)).toBe(200);
    expect(JSON.stringify(cat.body)).not.toContain('"lk_procurement_order_id__');
  });
});
