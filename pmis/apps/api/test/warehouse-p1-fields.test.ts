import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 4139 (records review P1): warehouse header total value/currency, store location, storekeeper/receiver,
 * supplier link and the delivery/return note file. Line items stay in wh_movement_lines (structural, out of scope). */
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

describe('warehouse P1 fields (4139)', () => {
  it('seeds the new header fields with their types', async () => {
    const f = await db.query(
      `SELECT code, field_type FROM register_fields WHERE register_key = 'warehouse' AND code IN
       ('store_location','storekeeper','receiver','total_value','currency','supplier_party','delivery_note_file') ORDER BY code`,
    );
    const by = Object.fromEntries(f.rows.map((r) => [r.code, r.field_type]));
    expect(Object.keys(by).sort()).toEqual(['currency', 'delivery_note_file', 'receiver', 'store_location', 'storekeeper', 'supplier_party', 'total_value']);
    expect(by.storekeeper).toBe('user');
    expect(by.receiver).toBe('user');
    expect(by.total_value).toBe('number');
    expect(by.delivery_note_file).toBe('file');
  });

  it('links the supplier to the contractors register (a hint, not enforced)', async () => {
    const l = await db.query(
      `SELECT target_register, target_record_type, enforce FROM register_links WHERE register_key = 'warehouse' AND field_code = 'supplier_party'`,
    );
    expect(l.rows).toEqual([{ target_register: 'contractors', target_record_type: 'company', enforce: false }]);
  });
});
