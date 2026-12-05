import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 8037 (records review P0): optical fiber (hlc) route/cable detail, OTDR/test evidence, splitter/port identity,
 * commercials, and fiber_status becomes the Settings list FiberStatus (spec list:FiberStatus; pending and open). */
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

describe('optical fiber P0 fields (8037)', () => {
  it('seeds the new hlc fields with their types and section', async () => {
    const f = await db.query(
      `SELECT code, field_type, section FROM register_fields WHERE register_key = 'hlc' AND code IN
       ('service_order_ref','route_length_km','cable_type','fiber_count','fiber_mode','otdr_loss_db','test_report_ref','test_evidence_file',
        'olt_port','splitter_ref','service_cost') ORDER BY code`,
    );
    const by = Object.fromEntries(f.rows.map((r) => [r.code, r]));
    expect(Object.keys(by).sort()).toEqual([
      'cable_type', 'fiber_count', 'fiber_mode', 'olt_port', 'otdr_loss_db', 'route_length_km', 'service_cost', 'service_order_ref',
      'splitter_ref', 'test_evidence_file', 'test_report_ref',
    ]);
    expect(by.route_length_km.field_type).toBe('number');
    expect(by.fiber_count.field_type).toBe('number');
    expect(by.otdr_loss_db.field_type).toBe('number');
    expect(by.fiber_mode.field_type).toBe('list');
    expect(by.test_evidence_file.field_type).toBe('file');
    expect(by.splitter_ref.section).toBe('Installation and test');
    expect(by.service_order_ref.section).toBe('Request');
  });

  it('turns fiber_status into the Settings list FiberStatus, pending and open', async () => {
    const f = await db.query(`SELECT field_type, list_catalogue, options FROM register_fields WHERE register_key = 'hlc' AND code = 'fiber_status'`);
    expect(f.rows).toEqual([{ field_type: 'list_code', list_catalogue: 'FiberStatus', options: null }]);
    const c = await db.query(`SELECT status, allow_other FROM list_catalogues WHERE code = 'FiberStatus'`);
    expect(c.rows).toEqual([{ status: 'pending', allow_other: true }]);
    const v = await db.query(`SELECT code FROM list_values WHERE catalogue_code = 'FiberStatus' ORDER BY sort_order`);
    const codes = v.rows.map((r) => r.code);
    // the 056 seeds (the old Master list) include the two values the spec's scope-conflict rule names (DQ07)
    expect(codes).toContain('No Fiber');
    expect(codes).toContain('Through MW Link');
  });

  it('keeps the wording already recorded (open list) while known labels resolve to their code', async () => {
    const known = await db.query(`SELECT reg_list_value('FiberStatus', 'No Fiber') AS v`);
    expect(known.rows[0].v).toBe('No Fiber');
    const known2 = await db.query(`SELECT reg_list_value('FiberStatus', 'Through MW Link') AS v`);
    expect(known2.rows[0].v).toBe('Through MW Link');
    const free = await db.query(`SELECT reg_list_value('FiberStatus', 'Damaged by third party') AS v`);
    expect(free.rows[0].v).toBe('Damaged by third party');
  });
});
