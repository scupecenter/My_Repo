// FEAT-28: prediction rules. Pure mirrors of the SQL doors: a model
// enables only with a back-test better than the simple baseline, the
// score is an explainable logistic over weighted features, reasons are
// the top contributions, and scores are proposals only.

export interface MlFeature {
  key: string; weight: number; labelEn?: string; labelAr?: string;
}
export interface MlModel {
  code: string; status: string;
  baselineMetric: number | null; backtestMetric: number | null;
}
export interface MlReason {
  key: string; labelEn: string; labelAr: string;
  value: number; contribution: number;
}

export function canEnable(model: MlModel): boolean {
  return model.backtestMetric !== null && model.baselineMetric !== null
    && model.backtestMetric < model.baselineMetric;
}

export function mae(cases: Array<{ predicted: number; actual: number }>): number {
  if (cases.length === 0) return 0;
  return cases.reduce((s, c) => s + Math.abs(c.predicted - c.actual), 0) / cases.length;
}

export function logisticScore(
  features: MlFeature[], inputs: Record<string, number>, intercept = -2,
): number {
  const z = intercept + features.reduce(
    (s, f) => s + f.weight * (inputs[f.key] ?? 0), 0);
  return Math.round((1 / (1 + Math.exp(-z))) * 10000) / 10000;
}

export function topReasons(
  features: MlFeature[], inputs: Record<string, number>, limit = 3,
): MlReason[] {
  return features
    .map((f) => ({
      key: f.key, labelEn: f.labelEn ?? f.key, labelAr: f.labelAr ?? f.key,
      value: inputs[f.key] ?? 0,
      contribution: Math.round(f.weight * (inputs[f.key] ?? 0) * 10000) / 10000,
    }))
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution))
    .slice(0, limit);
}

export function scoreBand(score: number): 'low' | 'medium' | 'high' | 'critical' {
  if (score >= 0.85) return 'critical';
  if (score >= 0.65) return 'high';
  if (score >= 0.4) return 'medium';
  return 'low';
}
