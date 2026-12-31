import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  billDisputed, consumptionAnomaly, deliveryAnomaly, esgPeriod,
  isDoubleBill, levelRiseLitres, weakBattery,
} from '../src/advanced-ops/energy-control';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312308_feat11_energy_control.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312308_feat11_energy_control/migration.sql'),
  'utf8');

describe('FEAT-11 energy and fuel control', () => {
  it('a delivery of 500 L with a level rise worth 400 L opens one anomaly', () => {
    const rise = levelRiseLitres(20, 60, 1000);
    expect(rise).toBe(400);
    const r = deliveryAnomaly(500, rise);
    expect(r.anomaly).toBe(true);
    expect(r.shortfall).toBe(100);
    expect(deliveryAnomaly(500, 495).anomaly).toBe(false);
  });

  it('generator hours expected burn against tank drop', () => {
    expect(consumptionAnomaly(100, 10, 1300)).toBe(true);
    expect(consumptionAnomaly(100, 10, 1010)).toBe(false);
  });

  it('a double bill is flagged; a bill outside tolerance is disputed', () => {
    const bill = { site_id: 's1', meter_no: 'M1', period_start: '2026-11-01', period_end: '2026-11-30' };
    expect(isDoubleBill([bill], bill)).toBe(true);
    expect(isDoubleBill([bill], { ...bill, meter_no: 'M2' })).toBe(false);
    expect(billDisputed(1500, 10000, 0.1).disputed).toBe(true);
    expect(billDisputed(1020, 10000, 0.1).disputed).toBe(false);
  });

  it('weak battery and ESG period equals the sum of readings', () => {
    expect(weakBattery(55)).toBe(true);
    expect(weakBattery(85)).toBe(false);
    const esg = esgPeriod({
      diesel_litres: [500, 300], grid_kwh: [1000, 500], solar_kwh: [200],
    });
    expect(esg).toMatchObject({ diesel_litres: 800, grid_kwh: 1500, solar_kwh: 200 });
  });

  it('migration+mirror identical; deliveries, bills, anomalies, trips, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const t of ['energy_sources', 'fuel_deliveries', 'energy_tariffs',
      'utility_bills', 'battery_tests', 'energy_anomalies',
      'energy_delivery_trips', 'energy_renewal_candidates']) {
      expect(sql).toContain(t);
    }
    expect(sql).toContain('fuel_short_delivery');
    expect(sql).toContain('double_bill');
    expect(sql).toContain('energy_esg_period');
    expect(sql).toContain('energy.control');
    expect(sql).toContain('"enabled":false');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('SECURITY DEFINER');
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('FEAT-11 execution proof as sham_app', () => {
  it('tariff save, dashboard, direct empty, anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.energy_tariff_save($1::jsonb, 'feat11 exec test') AS j`,
        [JSON.stringify({"name": "exec-tariff", "kind": "grid", "price_per_kwh": 0.5, "currency": "LYD", "valid_from": "2027-01-01"})])).rows[0].j);
      expect(JSON.stringify(saved)).toContain('exec-tariff');
      const dash = await asApp(async () => (await execDb.query(`SELECT public.energy_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(dash)).toContain('exec-tariff');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.energy_tariffs WHERE id = $1`, [saved.id])).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      const anon = await asApp(async () => (await execDb.query(`SELECT public.energy_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(anon)).not.toContain('exec-tariff');
      await expectRefused(() => execDb.query(
        `SELECT public.energy_tariff_save($1::jsonb, 'feat11 anon')`,
        [JSON.stringify({"name": "exec-tariff", "kind": "grid", "price_per_kwh": 0.5, "currency": "LYD", "valid_from": "2027-01-01"})]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
