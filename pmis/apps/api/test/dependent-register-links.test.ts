import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 1155: the dependent links are declared once, only where the field and the target register exist. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('dependent register links', () => {
  it('every declared link of the five has an installed target and enforce off', async () => {
    const r = await db.query(`SELECT l.register_key, l.field_code, l.enforce, EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = l.target_register) AS target_ok
      FROM register_links l WHERE (l.register_key, l.field_code) IN (('hse_indicators','ncr_record_id'), ('site_leases','stakeholder_id'), ('om_tickets','warranty_record_id'), ('material_reconciliation','boq_record_id'), ('lessons_learned','ncr_record_id'))`);
    for (const x of r.rows) { expect(x.target_ok).toBe(true); expect(x.enforce).toBe(false); }
  });
});
