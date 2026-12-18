import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 4142 (records review P1): rf_design frequency/band, antenna detail, TSSR and link-budget files;
 * acquisition rent and lease detail, plot area, contract file, access/utilities. */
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

describe('RF design and acquisition P1 fields (4142)', () => {
  it('seeds the new rf_design fields', async () => {
    const f = await db.query(
      `SELECT code, field_type FROM register_fields WHERE register_key = 'rf_design' AND code IN
       ('antenna_model','antenna_vendor','antenna_gain','frequency_band','channel','eirp_dbm','tssr_file','link_budget_file') ORDER BY code`,
    );
    const by = Object.fromEntries(f.rows.map((r) => [r.code, r.field_type]));
    expect(Object.keys(by).sort()).toEqual(['antenna_gain', 'antenna_model', 'antenna_vendor', 'channel', 'eirp_dbm', 'frequency_band', 'link_budget_file', 'tssr_file']);
    expect(by.tssr_file).toBe('file');
    expect(by.link_budget_file).toBe('file');
    expect(by.antenna_gain).toBe('number');
  });

  it('seeds the new acquisition fields', async () => {
    const f = await db.query(
      `SELECT code, field_type FROM register_fields WHERE register_key = 'acquisition' AND code IN
       ('plot_area_sqm','access_road','power_available','rent_amount','rent_currency','payment_frequency','deposit','lease_term_months','contract_file') ORDER BY code`,
    );
    const by = Object.fromEntries(f.rows.map((r) => [r.code, r.field_type]));
    expect(Object.keys(by).sort()).toEqual(['access_road', 'contract_file', 'deposit', 'lease_term_months', 'payment_frequency', 'plot_area_sqm', 'power_available', 'rent_amount', 'rent_currency']);
    expect(by.contract_file).toBe('file');
    expect(by.access_road).toBe('yes_no');
    expect(by.rent_amount).toBe('number');
  });
});
