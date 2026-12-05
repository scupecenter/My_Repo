import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 1054: the order value fields of the Procurement register. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('order value (1054)', () => {
  it('has po_value and po_currency on the Procurement register', async () => {
    const f = await db.query("SELECT code, field_type FROM register_fields WHERE register_key = 'procurement' AND code IN ('po_value', 'po_currency') ORDER BY code");
    expect(f.rows.map((x) => x.code)).toEqual(['po_currency', 'po_value']);
  });
});
