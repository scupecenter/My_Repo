import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 4145 (records review P1): car_dispatcher trip execution (odometer, fuel, cost), booking approver,
 * driver licence, cancellation, seats; financial_advances approver/approval, budget ref, settlement, write-off, receipt check. */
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

describe('car dispatcher and financial advances P1 fields (4145)', () => {
  it('seeds the new fields with their types', async () => {
    const f = await db.query(
      `SELECT register_key, code, field_type FROM register_fields WHERE (register_key, code) IN
       (('car_dispatcher','driver_licence_no'),('car_dispatcher','driver_licence_expiry'),('car_dispatcher','seats'),('car_dispatcher','booking_approver'),
        ('car_dispatcher','odometer_start'),('car_dispatcher','odometer_end'),('car_dispatcher','fuel_liters'),('car_dispatcher','trip_cost'),
        ('car_dispatcher','cancellation_reason'),('car_dispatcher','cancellation_date'),
        ('financial_advances','budget_ref'),('financial_advances','approver'),('financial_advances','approval_date'),
        ('financial_advances','settlement_date'),('financial_advances','write_off'),('financial_advances','receipt_verified')) ORDER BY 1, 2`,
    );
    expect(f.rows.length).toBe(16);
    const by = Object.fromEntries(f.rows.map((r) => [`${r.register_key}.${r.code}`, r.field_type]));
    expect(by['car_dispatcher.booking_approver']).toBe('user');
    expect(by['car_dispatcher.odometer_start']).toBe('number');
    expect(by['financial_advances.approver']).toBe('user');
    expect(by['financial_advances.write_off']).toBe('yes_no');
    expect(by['financial_advances.receipt_verified']).toBe('yes_no');
  });
});
