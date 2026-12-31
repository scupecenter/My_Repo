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
