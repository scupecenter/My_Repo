import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 4134 (records review P1): procurement money (value, currency, VAT, terms), supplier link, expected delivery,
 * the PR/PO document, and order_status becomes the Settings list OrderStatus (pending and open). */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('procurement P1 fields (4134)', () => {
  it('seeds the new procurement fields with their types', async () => {
    const f = await db.query(
      `SELECT code, field_type FROM register_fields WHERE register_key = 'procurement' AND code IN
       ('supplier_party','pr_value','currency','vat_amount','payment_terms','expected_delivery_date','po_file') ORDER BY code`,
    );
    const by = Object.fromEntries(f.rows.map((r) => [r.code, r.field_type]));
    expect(Object.keys(by).sort()).toEqual(['currency', 'expected_delivery_date', 'payment_terms', 'po_file', 'pr_value', 'supplier_party', 'vat_amount']);
    expect(by.pr_value).toBe('number');
    expect(by.currency).toBe('list');
    expect(by.po_file).toBe('file');
    expect(by.expected_delivery_date).toBe('date');
  });

  it('turns order_status into the Settings list OrderStatus, pending and open, and links the supplier to contractors', async () => {
    const f = await db.query(`SELECT field_type, list_catalogue, options FROM register_fields WHERE register_key = 'procurement' AND code = 'order_status'`);
    expect(f.rows).toEqual([{ field_type: 'list_code', list_catalogue: 'OrderStatus', options: null }]);
    const c = await db.query(`SELECT status, allow_other FROM list_catalogues WHERE code = 'OrderStatus'`);
    expect(c.rows).toEqual([{ status: 'pending', allow_other: true }]);
    const l = await db.query(
      `SELECT target_register, target_record_type, enforce FROM register_links WHERE register_key = 'procurement' AND field_code = 'supplier_party'`,
    );
    expect(l.rows).toEqual([{ target_register: 'contractors', target_record_type: 'company', enforce: false }]);
  });

  it('keeps recorded order-status wording (open list) while known labels resolve to their code', async () => {
    const known = await db.query(`SELECT reg_list_value('OrderStatus', 'Ordered') AS v`);
    expect(known.rows[0].v).toBe('Ordered');
    const free = await db.query(`SELECT reg_list_value('OrderStatus', 'Waiting for customs') AS v`);
    expect(free.rows[0].v).toBe('Waiting for customs');
  });
});
