import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 8008 (records review P0): grid power (gecol) capacity, utility references, meter details, costs, evidence file,
 * contractor link and its own status list. The status catalogue is pending and open until the owner fixes the values in Settings. */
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

describe('grid power P0 fields (8008)', () => {
  it('seeds the new gecol fields with their types, sections and catalogues', async () => {
    const f = await db.query(
      `SELECT code, field_type, section, list_catalogue FROM register_fields WHERE register_key = 'gecol' AND code IN
       ('gecol_status','application_no','quote_ref','utility_account_no','contractor_party','capacity_kw','capacity_kva','voltage_level','phase_type',
        'connection_fee','deposit','payment_ref','evidence_file','meter_type','meter_tariff','meter_reading_start') ORDER BY code`,
    );
    const by = Object.fromEntries(f.rows.map((r) => [r.code, r]));
    expect(Object.keys(by).sort()).toEqual([
      'application_no', 'capacity_kva', 'capacity_kw', 'connection_fee', 'contractor_party', 'deposit', 'evidence_file', 'gecol_status',
      'meter_reading_start', 'meter_tariff', 'meter_type', 'payment_ref', 'phase_type', 'quote_ref', 'utility_account_no', 'voltage_level',
    ]);
    expect(by.gecol_status).toMatchObject({ field_type: 'list_code', list_catalogue: 'GecolStatus', section: 'Request' });
    expect(by.capacity_kw.field_type).toBe('number');
    expect(by.capacity_kva.field_type).toBe('number');
    expect(by.phase_type.field_type).toBe('list');
    expect(by.evidence_file.field_type).toBe('file');
    expect(by.meter_type.section).toBe('Meter and power-on');
  });

  it('seeds GecolStatus pending and open, and the contractor link to the contractors register', async () => {
    const c = await db.query(`SELECT status, allow_other FROM list_catalogues WHERE code = 'GecolStatus'`);
    expect(c.rows).toEqual([{ status: 'pending', allow_other: true }]);
    const v = await db.query(`SELECT code FROM list_values WHERE catalogue_code = 'GecolStatus' ORDER BY sort_order`);
    expect(v.rows.map((r) => r.code)).toEqual(['InProgress', 'WaitingOnUtility', 'Rejected', 'Cancelled', 'Energized']);
    const l = await db.query(
      `SELECT target_register, target_record_type, same_site, label_fields, enforce FROM register_links WHERE register_key = 'gecol' AND field_code = 'contractor_party'`,
    );
    expect(l.rows).toEqual([
      { target_register: 'contractors', target_record_type: 'company', same_site: false, label_fields: ['contractor_name', 'contract_ref'], enforce: false },
    ]);
  });

  it('keeps an unlisted status wording (open list) while known labels resolve to their code', async () => {
    const known = await db.query(`SELECT reg_list_value('GecolStatus', 'Waiting on the utility') AS v`);
    expect(known.rows[0].v).toBe('WaitingOnUtility');
    const free = await db.query(`SELECT reg_list_value('GecolStatus', 'Postponed by the site') AS v`);
    expect(free.rows[0].v).toBe('Postponed by the site');
  });
});
