import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, actor } from './wf-helpers';

/**
 * Migration 4382 (carry of closed #543): one RAISE LOG line in the scenario-rule probe branch of site_new_clean_core, diagnostic only. Checked
 * against a real database: the live function carries the line, and the patched function still checks a site and creates it. Region 7 is the
 * working region.
 */
let app: NestExpressApplication;
let db: PgClient;
const R = 7;
const TAG = randomBytes(3).toString('hex').toUpperCase();
let l1: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  l1 = await actor(app, db, { level: 'entry', regions: [R], grants: [['sites', 'view'], ['sites', 'create']] });
  await db.query('DELETE FROM matrix_cells WHERE register_key = $1 AND level = 1 AND region_id = $2', ['site_creation', R]);
  const c = await db.query(`INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ('site_creation', 1, 'any_one', $1, false, now()) RETURNING id`, [R]);
  await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user', $2)`, [c.rows[0].id, l1.user.id]);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('site_new_clean probe log against the database (4382)', () => {
  it('the live function carries the diagnostic line and keeps the refusal text the person sees', async () => {
    const d = await db.query(`SELECT pg_get_functiondef('site_new_clean_core(jsonb,uuid)'::regprocedure) AS d`);
    const def = String(d.rows[0].d);
    expect(def).toContain("RAISE LOG 'site_new_clean probe failed: sqlstate % message %', SQLSTATE, SQLERRM;");
    expect(def).toContain('The site could not be checked against the scenario rules.');
  });

  it('the patched function still checks a site against the scenario rules and the site is created', async () => {
    const r = await l1.api.call('post', '/sites', {
      site_code: `PL${TAG}A`, region_id: R, delivery_scenario: 'new_build',
      name: `Probe Log ${TAG}`, latitude: '31.900000', longitude: '12.900000',
    });
    expect(r.status).toBe(201);
  });
});
