import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkCapacity, freeHeightBands, inspectionOverdue, loadUnits,
} from '../src/gis/structures';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312315_feat20_structures.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312315_feat20_structures/migration.sql'),
  'utf8');

describe('FEAT-20 tower and roof capacity record', () => {
  it('accept: a tenant above the limit is blocked until a newer assessment', () => {
    const blocked = checkCapacity({
      maxLoadUnits: 100, currentLoadUnits: 90, addedLoadUnits: 20,
      assessmentUtilisationPct: 90, assessmentValid: true, limitPct: 100,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.requiresNewAnalysis).toBe(true);
    expect(blocked.projectedUtilisationPct).toBe(110);
    const noAssessment = checkCapacity({
      maxLoadUnits: 100, currentLoadUnits: 10, addedLoadUnits: 5,
      assessmentUtilisationPct: null, assessmentValid: false, limitPct: 100,
    });
    expect(noAssessment.allowed).toBe(false);
    const ok = checkCapacity({
      maxLoadUnits: 100, currentLoadUnits: 50, addedLoadUnits: 20,
      assessmentUtilisationPct: 50, assessmentValid: true, limitPct: 100,
    });
    expect(ok.allowed).toBe(true);
  });

  it('load units, free height positions and inspection overdue', () => {
    const loads = [
      { id: '1', heightM: 40, windAreaM2: 2, weightKg: 100, state: 'existing' as const },
      { id: '2', heightM: 10, windAreaM2: 1, weightKg: 50, state: 'removed' as const },
    ];
    expect(loadUnits(loads)).toBe(8.1);
    const bands = freeHeightBands(50, loads);
    expect(bands.find((b) => b.fromM === 40)?.free).toBe(false);
    expect(bands.find((b) => b.fromM === 0)?.free).toBe(true);
    expect(inspectionOverdue('2026-01-01', '2026-12-31')).toBe(true);
  });

  it('migration+mirror identical; structures, loads, assessments, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'structures', 'structure_loads', 'structure_assessments', 'structure_check',
      'design_wind', 'utilisation_pct', 'sites.structures', '"enabled":false',
      'CW_ENG', 'RF_ENG', 'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
    ]) expect(sql).toContain(needle);
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('FEAT-20 execution proof as sham_app', () => {
  it('structure save for a real site when enabled, dashboard, direct empty, anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      await execDb.query(`UPDATE settings SET value = value || '{"enabled":true}'::jsonb WHERE key = 'sites.structures'`);
      const { makeSite } = await import('./wf-helpers');
      const site = await makeSite(execDb);
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.structure_save($1::jsonb, 'feat20 exec test') AS j`,
        [JSON.stringify({ site_id: site.id, code: 'EXEC-STR-1', type: 'tower', height_m: 40, state: 'active' })])).rows[0].j);
      expect(JSON.stringify(saved)).toContain('EXEC-STR-1');
      const dash = await asApp(async () => (await execDb.query(`SELECT public.structures_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(dash)).toContain('EXEC-STR-1');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.structures WHERE code = 'EXEC-STR-1'`)).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      const anon = await asApp(async () => (await execDb.query(`SELECT public.structures_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(anon)).not.toContain('EXEC-STR-1');
      await expectRefused(() => execDb.query(
        `SELECT public.structure_save($1::jsonb, 'feat20 anon')`,
        [JSON.stringify({ site_id: site.id, code: 'ANON-STR', type: 'tower' })]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
