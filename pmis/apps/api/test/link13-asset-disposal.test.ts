import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { plainAdmin, type Actor } from './wf-helpers';

/** LINK-13: a 16-year-old asset proposes disposal; committee set -> steering. */
let app: NestExpressApplication; let db: PgClient; let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });

describe('LINK-13 asset disposal candidate', () => {
  it('age/condition/warranty reasons compute and the nightly tick proposes once with steering', async () => {
    await db.query('BEGIN');
    try {
      const committee = (await db.query(
        `INSERT INTO steering_committees (code, name_en) VALUES ('link13', 'LINK-13') RETURNING id`)).rows[0].id;
      await db.query(
        `INSERT INTO settings (key, value, description, updated_at) VALUES
           ('assets.register', '{"enabled": true}'::jsonb, 'LINK-13 test', now()),
           ('assets.decommission', $1::jsonb, 'LINK-13 test', now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [JSON.stringify({ enabled: true, min_age_years: 10, cost_ratio: 0.6, committee_id: committee, presenter_id: admin.user.id })]);
      const asset = (await db.query(
        `INSERT INTO asset_lifecycle (code, asset_ref, title_en, condition, status, commissioned_at, warranty_end, created_by)
         VALUES ('LINK13-1', 'LINK13-1', 'Old BTS', 'poor', 'in_service',
                 current_date - interval '16 years', current_date - 1, $1) RETURNING id`, [admin.user.id])).rows[0].id;
      // Execute as sham_app, the role the API and the nightly job connect
      // as; the superuser connection alone would mask a missing grant.
      await db.query('SET LOCAL ROLE sham_app');
      const cand = (await db.query(`SELECT asset_disposal_candidate($1) AS j`, [asset])).rows[0].j;
      await db.query('RESET ROLE');
      expect(cand.candidate).toBe(true);
      expect(cand.reasons).toEqual(expect.arrayContaining(['age', 'condition', 'warranty_ended']));
      await beginAs(db, null, { via: 'job', jobName: 'asset_decommission' });
      await db.query('SET LOCAL ROLE sham_app');
      const n = (await db.query(`SELECT asset_decommission_tick() AS n`)).rows[0].n;
      await db.query('RESET ROLE');
      expect(n).toBe(1);
      const req = await db.query(
        `SELECT steering_submission_id FROM asset_disposal_requests WHERE asset_id = $1 AND removed_at IS NULL`, [asset]);
      expect(req.rows).toHaveLength(1);
      expect(req.rows[0].steering_submission_id).toBeTruthy();
    } finally { await db.query('ROLLBACK'); }
  });
});
