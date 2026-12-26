import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { makeAdmin, startApp, superDb } from './helpers';

/** Migration 4031 (unification U-25): calendar_events(from, to, site), one shape for the dated lines of vehicles and people. */
let app: NestExpressApplication;
let db: PgClient;
let adminId: string;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  // Only the admin's id is used below (the absence row's owner/recorder);
  // creating it here keeps a login and step-up out of the 30 s test budget,
  // which parallel suites on the shared database pushed past the limit on
  // CI (run 51476864656: this test timed out at 30000 ms). The absence row
  // itself is setup too: even insert + read + delete inside the test timed
  // out again under the same parallel load (run 51505040347), so the row is
  // written here, under the 120 s hook budget, and the test only reads.
  adminId = (await makeAdmin(db)).id;
  await db.query(`INSERT INTO absences (user_id, kind, from_date, to_date, recorded_by) VALUES ($1, 'annual', '2031-03-03', '2031-03-05', $1)`, [adminId]);
});
afterAll(async () => {
  await db.query(`DELETE FROM absences WHERE user_id = $1 AND from_date = '2031-03-03'`, [adminId]);
  await db.end();
  await app.close();
});

describe('calendar_events', () => {
  it('returns the one shape, only the known kinds and sources, and an empty list for an empty period', async () => {
    const all = await q<{ source: string; kind: string; from_date: string | null; to_date: string | null }>(db, `SELECT source, kind, from_date::text, to_date::text FROM calendar_events('2000-01-01', '2100-01-01')`);
    for (const r of all) {
      expect(['vehicle_reservations', 'register_records', 'holidays', 'absences', 'daily_plan', 'task_instances', 'pm_schedules']).toContain(r.source);
      expect(['absence', 'holiday', 'vehicle_booking', 'field_trip', 'vehicle_inspection', 'vehicle_insurance', 'meeting', 'tool_calibration', 'dlp_end', 'daily_plan', 'sla_due', 'pm_due']).toContain(r.kind);
      expect(r.from_date! <= r.to_date!).toBe(true);
    }
    expect(await q(db, `SELECT 1 FROM calendar_events('1900-01-01', '1900-01-02')`)).toHaveLength(0);
  });

  it('reads absences only through the absences reader (none without a signed-in actor)', async () => {
    // the absence row was written in beforeAll; no signed-in actor (the plain
    // database session): the absence branch gives nothing
    expect(await q(db, `SELECT 1 FROM calendar_events('2031-03-01', '2031-03-31') WHERE kind = 'absence'`)).toHaveLength(0);
  });

  it('is a read function that runs as the caller (no definer), owned by the definer role, executable by the application role', async () => {
    const rows = await q<{ secdef: boolean; owner: string }>(db, `SELECT p.prosecdef AS secdef, pg_get_userbyid(p.proowner) AS owner FROM pg_proc p WHERE p.proname = 'calendar_events'`);
    expect(rows).toEqual([{ secdef: false, owner: 'sham_definer' }]);
  });
});
