import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 4146 (records review 2026-12-05): outbound link fields for permits_hse / procurement / contractors
 * (G-B22, G-B23, G-B24), enforce=false, and the same_site fix on the five site-scoped procurement links (G-B08). */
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

describe('outbound links (4146)', () => {
  it('seeds the four link fields and their register_links rows with enforce=false', async () => {
    const f = await db.query(
      `SELECT register_key, code FROM register_fields WHERE (register_key, code) IN
       (('permits_hse','procurement_record_id'),('permits_hse','acquisition_record_id'),
        ('procurement','contractor_record_id'),('contractors','procurement_record_id'))`,
    );
    expect(f.rows.length).toBe(4);
    const l = await db.query(
      `SELECT register_key, field_code, target_register, same_site, enforce FROM register_links
       WHERE (register_key, field_code) IN
       (('permits_hse','procurement_record_id'),('permits_hse','acquisition_record_id'),
        ('procurement','contractor_record_id'),('contractors','procurement_record_id'))`,
    );
    expect(l.rows.length).toBe(4);
    for (const r of l.rows) expect(r.enforce).toBe(false);
    const by = Object.fromEntries(l.rows.map((r) => [`${r.register_key}.${r.field_code}`, r]));
    expect(by['permits_hse.procurement_record_id'].same_site).toBe(true);
    expect(by['procurement.contractor_record_id'].target_register).toBe('contractors');
  });
  it('sets same_site on the five site-scoped procurement links (G-B08)', async () => {
    const r = await db.query(
      `SELECT register_key, same_site FROM register_links
       WHERE target_register = 'procurement' AND register_key IN ('dismantle','car_dispatcher','grid_power','contract_boq','meetings')`,
    );
    expect(r.rows.length).toBeGreaterThanOrEqual(5);
    for (const row of r.rows) expect(row.same_site).toBe(true);
  });
});
