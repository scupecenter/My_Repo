import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 4096 (FINAL-S3): the HLC internal fiber team is a Settings list, open so a typed team still saves. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => { app = await startApp(); db = await superDb(); });
beforeEach(async () => { await db.query('SELECT pg_advisory_lock(770101)'); });
afterEach(async () => { await db.query('SELECT pg_advisory_unlock(770101)'); });
afterAll(async () => { await db.end(); await app.close(); });

describe('hlc internal fiber team list', () => {
  it('switches the field to the FiberTeam list, open, with no value lost', async () => {
    const f = await db.query(`SELECT field_type, list_catalogue FROM register_fields WHERE register_key = 'hlc' AND code = 'internal_fiber_team'`);
    expect(f.rows).toEqual([{ field_type: 'list_code', list_catalogue: 'FiberTeam' }]);
    const c = await db.query(`SELECT allow_other FROM list_catalogues WHERE code = 'FiberTeam'`);
    expect(c.rows).toEqual([{ allow_other: true }]);
    // every team name typed in an HLC record is a choice of the list
    const missing = await db.query(`SELECT DISTINCT btrim(r.data ->> 'internal_fiber_team') AS v FROM register_records r
       WHERE r.register_key = 'hlc' AND jsonb_typeof(r.data -> 'internal_fiber_team') = 'string' AND btrim(r.data ->> 'internal_fiber_team') <> ''
         AND char_length(btrim(r.data ->> 'internal_fiber_team')) <= 80
         AND NOT EXISTS (SELECT 1 FROM list_values y WHERE y.catalogue_code = 'FiberTeam' AND lower(y.code) = lower(btrim(r.data ->> 'internal_fiber_team')))`);
    expect(missing.rows).toEqual([]);
  });
});
