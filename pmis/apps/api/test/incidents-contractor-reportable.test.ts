import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { superDb } from './helpers';

/** R-3 14a/14b (migration 4103): an incident names the responsible contractor (declared link to
 *  Contractors) and carries the authority-reportable flag and the authority notification date. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('R-3 14a/14b: incident contractor link and authority-reportable fields', () => {
  it('seeds the three optional fields on the incidents register', async () => {
    const rows = await q<{ code: string; field_type: string; section: string }>(
      db,
      `SELECT code, field_type, section FROM register_fields WHERE register_key = 'incidents' AND is_active`,
    );
    const by = Object.fromEntries(rows.map((r) => [r.code, r]));
    expect(by['reportable']?.field_type).toBe('yes_no');
    expect(by['authority_notified_date']?.field_type).toBe('date');
    expect(by['contractor_record_id']?.field_type).toBe('text');
  });

  it('declares the contractor link to the contractors register, enforce off', async () => {
    const rows = await q<{ target_register: string; enforce: boolean }>(
      db,
      `SELECT target_register, enforce FROM register_links WHERE register_key = 'incidents' AND field_code = 'contractor_record_id'`,
    );
    expect(rows).toEqual([{ target_register: 'contractors', enforce: false }]);
  });
});
