import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { plainAdmin, type Actor } from './wf-helpers';
import { forecastPct, gapPct, isEstimate, populationCoveredPct }
  from '../src/dashboard/coverage-obligations';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202701010102_feat09_coverage_obligations.sql'), 'utf8');
const mirror = readFileSync(join(root,
  'apps/api/prisma/migrations/202701010102_feat09_coverage_obligations/migration.sql'), 'utf8');

describe('FEAT-09 rules', () => {
  it('hand calculation: two areas, population-weighted coverage', () => {
    // Area A 100,000 people, 80,000 covered; area B 50,000, 10,000 covered.
    expect(populationCoveredPct([
      { population: 100000, covered_population: 80000 },
      { population: 50000, covered_population: 10000 },
    ])).toBe(60);
    expect(gapPct(90, 60)).toBe(30);
    expect(isEstimate('radius')).toBe(true);
    expect(isEstimate('prediction_polygons')).toBe(false);
  });
  it('moving a wave earlier changes the forecast', () => {
    const late = forecastPct(60, 90, 30, 12);
    const early = forecastPct(60, 90, 330, 12);
    expect(early).toBeGreaterThan(late);
  });
  it('migration+mirror identical; optional off by default; no broad policy', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('regulatory.coverage');
    expect(sql).toContain('"enabled": false');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).not.toContain('USING (true)');
  });
});

let app: NestExpressApplication; let db: PgClient; let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });

describe('FEAT-09 under sham_app', () => {
  it('disabled refuses writes; enabled progress matches hand calculation; return flow', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id);
      await db.query('SET LOCAL ROLE sham_app');
      const off = (await db.query('SELECT public.coverage_progress_json() AS j')).rows[0].j;
      expect(off.enabled).toBe(false);
      await db.query('SAVEPOINT feat09_refused');
      await expect(db.query(`SELECT public.coverage_area_save($1::jsonb, $2) AS j`,
        [JSON.stringify({ code: 'FEAT09-X', name_en: 'X', population: 1 }), 'FEAT-09 disabled test']))
        .rejects.toThrow(/disabled in Settings/);
      await db.query('ROLLBACK TO SAVEPOINT feat09_refused');
      await db.query('RESET ROLE');
      await db.query(`UPDATE settings SET value = value || '{"enabled": true}'::jsonb
        WHERE key = 'regulatory.coverage'`);
      await db.query('SET LOCAL ROLE sham_app');
      const a = (await db.query(`SELECT public.coverage_area_save($1::jsonb, $2) AS j`,
        [JSON.stringify({ code: 'FEAT09-A', name_en: 'Area A', population: 100000 }),
         'FEAT-09 import areas'])).rows[0].j;
      const b = (await db.query(`SELECT public.coverage_area_save($1::jsonb, $2) AS j`,
        [JSON.stringify({ code: 'FEAT09-B', name_en: 'Area B', population: 50000 }),
         'FEAT-09 import areas'])).rows[0].j;
      await db.query(`SELECT public.coverage_obligation_save($1::jsonb, $2) AS j`,
        [JSON.stringify({ area_id: a.id, target_pct: 90, due_date: '2027-12-31',
          technology: '4g', licence_ref: 'LIC-FEAT09' }), 'FEAT-09 obligation']);
      await db.query(`SELECT public.coverage_measurement_save($1::jsonb, $2) AS j`,
        [JSON.stringify({ area_id: a.id, covered_population: 80000, technology: '4g' }),
         'FEAT-09 two on-air sites']);
      await db.query(`SELECT public.coverage_measurement_save($1::jsonb, $2) AS j`,
        [JSON.stringify({ area_id: b.id, covered_population: 10000, technology: '4g' }),
         'FEAT-09 measurement B']);
      const progress = (await db.query('SELECT public.coverage_progress_json() AS j')).rows[0].j;
      expect(progress.enabled).toBe(true);
      expect(progress.is_estimate).toBe(true);
      const item = progress.items.find((i: { area_code: string }) => i.area_code === 'FEAT09-A');
      expect(Number(item.reached_pct)).toBe(80);
      expect(Number(item.gap_pct)).toBe(10);
      const ret = (await db.query(`SELECT public.regulator_return_generate($1, $2) AS j`,
        ['2027-Q1', 'FEAT-09 quarterly return'])).rows[0].j;
      expect(ret.status).toBe('generated');
      await db.query('SAVEPOINT feat09_self');
      await expect(db.query(
        `SELECT public.regulator_return_transition($1, 'approve', $2) AS j`,
        [ret.id, 'FEAT-09 self approve'])).rejects.toThrow(/second person/);
      await db.query('ROLLBACK TO SAVEPOINT feat09_self');
      const row = (await db.query(
        `SELECT default_value, screen, owner_door FROM settings_registry WHERE key = 'regulatory.coverage'`)).rows[0];
      expect(row.default_value.enabled).toBe(false);
      expect(row.default_value.estimate_label_required).toBe(true);
      expect(row.screen).toBe('/settings/regulatory/coverage');
      expect(row.owner_door).toBe('admin_save_setting');
      await db.query('RESET ROLE');
    } finally { await db.query('ROLLBACK'); }
  });
});
