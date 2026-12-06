import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 4136 (records review P1): permits & HSE permit document, issuing authority and fee, renewal link and reminder,
 * and the N/A approver as a user. The PTW checks are already the Settings list EHSCheck (056). */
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

describe('permits & HSE P1 fields (4136)', () => {
  it('seeds the new permit fields with their types and sections', async () => {
    const f = await db.query(
      `SELECT code, field_type, section FROM register_fields WHERE register_key = 'permits_hse' AND code IN
       ('issuing_authority','permit_fee','fee_receipt_ref','permit_file','renewal_of','renewal_reminder_date','na_approved_by_user') ORDER BY code`,
    );
    const by = Object.fromEntries(f.rows.map((r) => [r.code, r]));
    expect(Object.keys(by).sort()).toEqual(['fee_receipt_ref', 'issuing_authority', 'na_approved_by_user', 'permit_fee', 'permit_file', 'renewal_of', 'renewal_reminder_date']);
    expect(by.permit_fee.field_type).toBe('number');
    expect(by.permit_file.field_type).toBe('file');
    expect(by.na_approved_by_user.field_type).toBe('user');
    expect(by.issuing_authority.section).toBe('Permit');
    expect(by.renewal_of.section).toBe('Validity');
  });

  it('links a renewal to the permit it renews and leaves the PTW checks on EHSCheck', async () => {
    const l = await db.query(
      `SELECT target_register, same_site, label_fields, enforce FROM register_links WHERE register_key = 'permits_hse' AND field_code = 'renewal_of'`,
    );
    expect(l.rows).toEqual([{ target_register: 'permits_hse', same_site: true, label_fields: ['permit_type', 'status'], enforce: false }]);
    const c = await db.query(`SELECT list_catalogue FROM register_fields WHERE register_key = 'permits_hse' AND code = 'jsa_tra'`);
    expect(c.rows).toEqual([{ list_catalogue: 'EHSCheck' }]);
  });
});
