import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { actor, plainAdmin, type Actor } from './wf-helpers';
import { forecastPct, gapPct, isEstimate, populationCoveredPct }
  from '../src/dashboard/coverage-obligations';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202701011417_feat09_coverage_obligations.sql'), 'utf8');
const mirror = readFileSync(join(root,
  'apps/api/prisma/migrations/202701011417_feat09_coverage_obligations/migration.sql'), 'utf8');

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
      // settings_registry is door-only for sham_app (9639); read the row as owner.
      await db.query('RESET ROLE');
      const row = (await db.query(
        `SELECT default_value, screen, owner_door FROM settings_registry WHERE key = 'regulatory.coverage'`)).rows[0];
      expect(row.default_value.enabled).toBe(false);
      expect(row.default_value.estimate_label_required).toBe(true);
      expect(row.screen).toBe('/admin/settings/regulatory/coverage');
      expect(row.owner_door).toBe('admin_save_setting');
      await db.query('RESET ROLE');
    } finally { await db.query('ROLLBACK'); }
  });
});

describe('V14-02 FEAT-09 authorization (IDOR differential)', () => {
  it('ordinary, region-limited and contractor actors are refused; all-regions regulatory manager, approver and signed job pass', async () => {
    const ordinary = await actor(app, db, { level: 'view', regions: [1], modules: ['sites'], grants: [] });
    const regional = await actor(app, db, { regions: [1], modules: ['regulatory'],
      grants: [['regulatory', 'view'], ['regulatory', 'edit'], ['regulatory', 'approve']] });
    const manager = await actor(app, db, { regions: null, modules: ['regulatory'],
      grants: [['regulatory', 'view'], ['regulatory', 'edit']] });
    const approver = await actor(app, db, { regions: null, modules: ['regulatory'],
      grants: [['regulatory', 'view'], ['regulatory', 'approve']] });
    const contractor = await actor(app, db, { regions: null, modules: null,
      grants: [['regulatory', 'view'], ['regulatory', 'edit'], ['regulatory', 'approve']] });
    const party = (await db.query(
      `INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', true) RETURNING id`,
      [`V14-02 Coverage Co ${Date.now()}`])).rows[0].id as string;
    await db.query('INSERT INTO external_portal_members (user_id, party_id) VALUES ($1, $2)',
      [contractor.user.id, party]);

    // HTTP layer while the optional module is off: authorization answers
    // first (403), the authorized manager reaches the disabled state.
    for (const who of [ordinary, regional, contractor]) {
      expect((await who.api.call('post', '/coverage/progress', {})).status).toBe(403);
      expect((await who.api.call('post', '/coverage/areas',
        { reason: 'v14 area', code: 'V1402-NO', name_en: 'No', population: 1 })).status).toBe(403);
      expect((await who.api.call('post', '/coverage/obligations',
        { reason: 'v14 obligation', area_id: '00000000-0000-4000-8000-000000000002',
          target_pct: 50, due_date: '2027-12-31' })).status).toBe(403);
      expect((await who.api.call('post', '/coverage/measurements',
        { reason: 'v14 measurement', area_id: '00000000-0000-4000-8000-000000000002',
          covered_population: 1 })).status).toBe(403);
      expect((await who.api.call('post', '/coverage/returns',
        { reason: 'v14 return', period_label: '2027-Q2' })).status).toBe(403);
    }
    // The unified kind door keeps approval and submission permissions
    // distinct: an edit-only manager cannot approve, an approve-only
    // approver cannot submit, and unauthorized actors are refused either way.
    const dummyReturn = '00000000-0000-4000-8000-000000000001';
    for (const who of [ordinary, regional, contractor]) {
      expect((await who.api.call('post', '/coverage/returns',
        { id: dummyReturn, status: 'approved', reason: 'v14 approve' })).status).toBe(403);
      expect((await who.api.call('post', '/coverage/returns',
        { id: dummyReturn, status: 'submitted', reason: 'v14 submit' })).status).toBe(403);
    }
    expect((await manager.api.call('post', '/coverage/returns',
      { id: dummyReturn, status: 'approved', reason: 'v14 manager approve' })).status).toBe(403);
    expect((await approver.api.call('post', '/coverage/returns',
      { id: dummyReturn, status: 'submitted', reason: 'v14 approver submit' })).status).toBe(403);
    const mgrProgress = await manager.api.call('post', '/coverage/progress', {});
    expect(mgrProgress.status).toBe(200);
    expect((mgrProgress.body as { enabled: boolean }).enabled).toBe(false);
    expect((await manager.api.call('post', '/coverage/areas',
      { reason: 'v14 area disabled', code: 'V1402-OFF', name_en: 'Off', population: 1 })).status)
      .toBe(422);
    // An unknown kind is not found, never a silent success.
    expect((await manager.api.call('post', '/coverage/unknown-kind', {})).status).toBe(404);

    // DB doors under sham_app with the module enabled inside the transaction.
    await db.query('BEGIN');
    try {
      await db.query(`UPDATE settings SET value = value || '{"enabled": true}'::jsonb
        WHERE key = 'regulatory.coverage'`);
      const refused = async (sql: string, params: unknown[], pattern: RegExp) => {
        await db.query('SAVEPOINT v1402_refused');
        await expect(db.query(sql, params)).rejects.toThrow(pattern);
        await db.query('ROLLBACK TO SAVEPOINT v1402_refused');
      };
      await beginAs(db, manager.user.id);
      await db.query('SET LOCAL ROLE sham_app');
      const area = (await db.query('SELECT public.coverage_area_save($1::jsonb, $2) AS j',
        [JSON.stringify({ code: `V1402-${Date.now()}`, name_en: 'V14 area', population: 1000 }),
         'v14 manager area'])).rows[0].j;
      await db.query('SELECT public.coverage_obligation_save($1::jsonb, $2) AS j',
        [JSON.stringify({ area_id: area.id, target_pct: 90, due_date: '2027-12-31' }),
         'v14 manager obligation']);
      await db.query('SELECT public.coverage_measurement_save($1::jsonb, $2) AS j',
        [JSON.stringify({ area_id: area.id, covered_population: 500 }), 'v14 manager measurement']);
      const progress = (await db.query('SELECT public.coverage_progress_json() AS j')).rows[0].j;
      expect(progress.enabled).toBe(true);
      const ret = (await db.query('SELECT public.regulator_return_generate($1, $2) AS j',
        ['2027-Q3', 'v14 manager return'])).rows[0].j;
      expect(ret.status).toBe('generated');
      await refused('SELECT public.coverage_require($1) AS j', ['edit'], /permission denied/);
      await db.query('RESET ROLE');

      for (const who of [ordinary, regional, contractor]) {
        await beginAs(db, who.user.id);
        await db.query('SET LOCAL ROLE sham_app');
        await refused('SELECT public.coverage_progress_json() AS j', [], /regulatory|portal/);
        await refused('SELECT public.coverage_area_save($1::jsonb, $2) AS j',
          [JSON.stringify({ code: 'V1402-X', name_en: 'X', population: 1 }), 'v14 refused area'],
          /regulatory|portal/);
        await refused('SELECT public.coverage_obligation_save($1::jsonb, $2) AS j',
          [JSON.stringify({ area_id: area.id, target_pct: 50, due_date: '2027-12-31' }),
           'v14 refused obligation'], /regulatory|portal/);
        await refused('SELECT public.coverage_measurement_save($1::jsonb, $2) AS j',
          [JSON.stringify({ area_id: area.id, covered_population: 1 }), 'v14 refused measurement'],
          /regulatory|portal/);
        await refused('SELECT public.regulator_return_generate($1, $2) AS j',
          ['2027-Q4', 'v14 refused return'], /regulatory|portal/);
        await refused('SELECT public.regulator_return_transition($1, $2, $3) AS j',
          [ret.id, 'approve', 'v14 refused approve'], /regulatory|portal/);
        await refused('SELECT public.regulator_return_transition($1, $2, $3) AS j',
          [ret.id, 'submit', 'v14 refused submit'], /regulatory|portal/);
        await refused('SELECT public.coverage_tick() AS j', [], /regulatory|portal/);
        await db.query('RESET ROLE');
      }

      await beginAs(db, approver.user.id);
      await db.query('SET LOCAL ROLE sham_app');
      const approved = (await db.query(
        'SELECT public.regulator_return_transition($1, $2, $3) AS j',
        [ret.id, 'approve', 'v14 approver approve'])).rows[0].j;
      expect(approved.status).toBe('approved');
      await db.query('RESET ROLE');

      await beginAs(db, manager.user.id);
      await db.query('SET LOCAL ROLE sham_app');
      const submitted = (await db.query(
        'SELECT public.regulator_return_transition($1, $2, $3, $4) AS j',
        [ret.id, 'submit', 'v14 manager submit', 'RCPT-V1402'])).rows[0].j;
      expect(submitted.status).toBe('submitted');
      await db.query('RESET ROLE');

      await beginAs(db, null, { via: 'job', jobName: 'coverage_tick' });
      await db.query('SET LOCAL ROLE sham_app');
      const ticked = (await db.query('SELECT public.coverage_tick() AS j')).rows[0].j;
      expect(typeof ticked).toBe('number');
      const jobProgress = (await db.query('SELECT public.coverage_progress_json() AS j')).rows[0].j;
      expect(jobProgress.enabled).toBe(true);
      await db.query('RESET ROLE');
    } finally { await db.query('ROLLBACK'); }
  });
});
