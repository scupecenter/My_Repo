import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 8010 (records review P1): contractors contact details, bank/payment details and contract value/currency.
 * Licence numbers and capacity stay out (owner decision D26). */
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

describe('contractors P1 fields (8010)', () => {
  it('seeds the new contractor fields with their types and sections', async () => {
    const f = await db.query(
      `SELECT code, field_type, section FROM register_fields WHERE register_key = 'contractors' AND code IN
       ('contact_email','contact_phone','address','contract_value','contract_currency','bank_name','bank_account_no') ORDER BY code`,
    );
    const by = Object.fromEntries(f.rows.map((r) => [r.code, r]));
    expect(Object.keys(by).sort()).toEqual(['address', 'bank_account_no', 'bank_name', 'contact_email', 'contact_phone', 'contract_currency', 'contract_value']);
    expect(by.contract_value.field_type).toBe('number');
    expect(by.contract_currency.field_type).toBe('list');
    expect(by.address.section).toBe('Company');
    expect(by.bank_name.section).toBe('Contract');
  });

  it('leaves the 056 list catalogues of the register untouched', async () => {
    const f = await db.query(
      `SELECT code, list_catalogue FROM register_fields WHERE register_key = 'contractors' AND code IN ('company_type','team_type','specialization') ORDER BY code`,
    );
    expect(f.rows).toEqual([
      { code: 'company_type', list_catalogue: 'CompanyType' },
      { code: 'specialization', list_catalogue: 'TeamSpecialization' },
      { code: 'team_type', list_catalogue: 'TeamType' },
    ]);
  });
});
