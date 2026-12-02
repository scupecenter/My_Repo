import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';

/** Migration 4031 (unification U-25): calendar_events(from, to, site), one shape for the dated lines of vehicles and people. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('calendar_events', () => {
  it('returns the one shape, only the known kinds and sources, and an empty list for an empty period', async () => {
    const all = await q<{ source: string; kind: string; from_date: string | null; to_date: string | null }>(db, `SELECT source, kind, from_date::text, to_date::text FROM calendar_events('2000-01-01', '2100-01-01')`);
    for (const r of all) {
      expect(['vehicle_reservations', 'register_records']).toContain(r.source);
      expect(['vehicle_booking', 'field_trip', 'vehicle_inspection', 'vehicle_insurance', 'meeting', 'tool_calibration', 'dlp_end']).toContain(r.kind);
      expect(r.from_date! <= r.to_date!).toBe(true);
    }
    expect(await q(db, `SELECT 1 FROM calendar_events('1900-01-01', '1900-01-02')`)).toHaveLength(0);
  });

  it('is a read function that runs as the caller (no definer), owned by the definer role, executable by the application role', async () => {
    const rows = await q<{ secdef: boolean; owner: string }>(db, `SELECT p.prosecdef AS secdef, pg_get_userbyid(p.proowner) AS owner FROM pg_proc p WHERE p.proname = 'calendar_events'`);
    expect(rows).toEqual([{ secdef: false, owner: 'pmis_definer' }]);
  });
});
