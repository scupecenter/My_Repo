import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canEnable, logisticScore, mae, scoreBand, topReasons,
} from '../src/pmo-predictive/prediction';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312322_feat28_prediction.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312322_feat28_prediction/migration.sql'),
  'utf8');

const features = [
  { key: 'age_years', weight: 0.3, labelEn: 'Age', labelAr: 'العمر' },
  { key: 'alarms_30d', weight: 0.5, labelEn: 'Alarms', labelAr: 'الإنذارات' },
  { key: 'fuel_anomaly', weight: 1.2, labelEn: 'Fuel anomaly', labelAr: 'شذوذ الوقود' },
];

describe('FEAT-28 prediction', () => {
  it('accept: a model cannot enable without back-test better than baseline', () => {
    expect(canEnable({ code: 'm', status: 'draft', baselineMetric: null, backtestMetric: null })).toBe(false);
    expect(canEnable({ code: 'm', status: 'backtested', baselineMetric: 0.2, backtestMetric: 0.25 })).toBe(false);
    expect(canEnable({ code: 'm', status: 'backtested', baselineMetric: 0.2, backtestMetric: 0.12 })).toBe(true);
    expect(mae([{ predicted: 1, actual: 0 }, { predicted: 0, actual: 0 }])).toBe(0.5);
    expect(sql).toContain('backtest_metric < baseline_metric');
    expect(sql).toContain('ml_backtest_run');
  });

  it('accept: each score shows its top reasons; proposals only', () => {
    const inputs = { age_years: 8, alarms_30d: 4, fuel_anomaly: 1 };
    const score = logisticScore(features, inputs);
    expect(score).toBeGreaterThan(0.85);
    expect(scoreBand(score)).toBe('critical');
    expect(topReasons(features, inputs)[0].key).toBe('age_years');
    expect(topReasons(features, inputs)).toHaveLength(3);
    expect(sql).toContain('"auto_action":false');
    expect(sql).toContain('ml_score_decide');
  });

  it('failure, energy and on-air kinds; migration+mirror; settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'ml_models', 'ml_scores', 'ml_backtest_cases',
      "'failure','energy','onair'", 'ai.prediction', '"enabled":false',
      'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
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
describe('FEAT-28 execution proof as sham_app', () => {
  it('ml model save when enabled, dashboard, direct empty, anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      await execDb.query(`UPDATE settings SET value = value || '{"enabled":true}'::jsonb WHERE key = 'ai.prediction'`);
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.ml_model_save($1::jsonb, 'feat28 exec test') AS j`,
        [JSON.stringify({"code": "EXEC-ML-1", "version": 1, "kind": "failure", "status": "draft"})])).rows[0].j);
      expect(JSON.stringify(saved)).toContain('EXEC-ML-1');
      const dash = await asApp(async () => (await execDb.query(`SELECT public.ml_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(dash)).toContain('EXEC-ML-1');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.ml_models WHERE id = $1`, [saved.id])).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      const anon = await asApp(async () => (await execDb.query(`SELECT public.ml_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(anon)).not.toContain('EXEC-ML-1');
      await expectRefused(() => execDb.query(
        `SELECT public.ml_model_save($1::jsonb, 'feat28 anon')`,
        [JSON.stringify({"code": "EXEC-ML-1", "version": 1, "kind": "failure", "status": "draft"})]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
