import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 4144 (records review P1): invoices currency/tax/payment detail and approval; contract_boq currency,
 * line status/total, measured quantity, revision; warranty_dlp DLP dates, claim money, retention, reminder;
 * tools_equipment purchase, location, warranty expiry, certificate file, maintenance history. */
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

describe('commercial P1 fields (4144)', () => {
  it('seeds the new fields across the four registers', async () => {
    const f = await db.query(
      `SELECT register_key, code, field_type FROM register_fields WHERE (register_key, code) IN
       (('invoices','currency'),('invoices','vat_amount'),('invoices','vat_rate'),('invoices','payment_method'),('invoices','paid_amount'),('invoices','approver'),('invoices','approval_date'),
        ('contract_boq','currency'),('contract_boq','effective_date'),('contract_boq','revision_no'),('contract_boq','line_status'),('contract_boq','line_total'),('contract_boq','measured_qty'),
        ('warranty_dlp','dlp_start_date'),('warranty_dlp','dlp_end_date'),('warranty_dlp','claim_amount'),('warranty_dlp','claim_currency'),('warranty_dlp','retention_amount'),('warranty_dlp','retention_release_date'),('warranty_dlp','reminder_date'),
        ('tools_equipment','purchase_date'),('tools_equipment','purchase_price'),('tools_equipment','supplier'),('tools_equipment','location'),('tools_equipment','warranty_expiry'),('tools_equipment','certificate_file'),('tools_equipment','maintenance_history')) ORDER BY 1, 2`,
    );
    expect(f.rows.length).toBe(27);
    const by = Object.fromEntries(f.rows.map((r) => [`${r.register_key}.${r.code}`, r.field_type]));
    expect(by['invoices.approver']).toBe('user');
    expect(by['invoices.payment_method']).toBe('list');
    expect(by['contract_boq.line_status']).toBe('list_code');
    expect(by['tools_equipment.certificate_file']).toBe('file');
  });

  it('seeds BoqLineStatus pending and open', async () => {
    const c = await db.query(`SELECT status, allow_other FROM list_catalogues WHERE code = 'BoqLineStatus'`);
    expect(c.rows).toEqual([{ status: 'pending', allow_other: true }]);
    const v = await db.query(`SELECT code FROM list_values WHERE catalogue_code = 'BoqLineStatus' ORDER BY sort_order`);
    expect(v.rows.map((r) => r.code)).toEqual(['Active', 'Amended', 'Closed', 'Cancelled']);
  });
});
