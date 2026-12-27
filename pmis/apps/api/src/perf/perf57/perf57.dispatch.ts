import type { Perf57Ctx, Perf57Field, Perf57Op, Perf57Store } from './persisted';

/**
 * PERF-05 + PERF-07 typed operations with real decision logic over the stored
 * perf57.measure settings, completing the api-perf measurement already in this
 * carrier (request/API percentiles, N+1 signal, budgets, regression alerts):
 * PERF-05 adds screen/API/DB/bundle measurement runs proven at thousands of
 * projects/sites scale with stored baselines and regression alert decisions;
 * PERF-07 adds per-request/per-screen N+1 shape analysis with query count and
 * database-time limits (warn first, enforce only from settings) and a hard
 * rule that sensitive parameter values are never logged or stored — shapes,
 * counts and timings only. No general cache, no optimistic update, no
 * speculative index: the safe-performance boundary stands.
 */
const f = (name: string, label_en: string, label_ar: string,
  type: Perf57Field['type'] = 'text', options?: string[]): Perf57Field =>
  ({ name, label_en, label_ar, type, ...(options ? { options } : {}) });

export const PERF57_OPS: Perf57Op[] = [
  { op: 'measure-run', item: 'PERF-05', write: true, fields: [
    f('surface', 'Measured surface', 'السطح المقاس', 'select', ['screen', 'api', 'db', 'bundle']),
    f('label', 'Screen / route / query / bundle label', 'اسم الشاشة/المسار/الاستعلام/الحزمة'),
    f('projects', 'Projects in dataset', 'المشاريع في البيانات', 'number'),
    f('sites', 'Sites in dataset', 'المواقع في البيانات', 'number'),
    f('samplesMs', 'Sample timings ms (comma separated)', 'قياسات العينات مللي ثانية', 'textarea'),
    f('bundleKb', 'Bundle size KB (bundle surface)', 'حجم الحزمة KB', 'number'),
    f('baselineP95Ms', 'Stored baseline p95 ms', 'خط الأساس p95', 'number'),
    f('baselineBundleKb', 'Stored baseline bundle KB', 'خط أساس الحزمة KB', 'number'),
    f('setBaseline', 'Store this run as the new baseline', 'حفظ هذا القياس خط أساس', 'boolean')] },
  { op: 'nplus1-analysis', item: 'PERF-07', write: true, fields: [
    f('route', 'Route / screen template', 'المسار/الشاشة'),
    f('shapes', 'Query shapes one per line: shape|count|dbMs (values never sent)', 'أشكال الاستعلامات', 'textarea'),
    f('totalQueries', 'Total queries in request', 'إجمالي الاستعلامات', 'number'),
    f('totalDbMs', 'Total database ms in request', 'إجمالي زمن قاعدة البيانات', 'number')] },
];

const s = (b: Record<string, unknown>, k: string): string =>
  typeof b[k] === 'string' ? (b[k] as string).trim() : '';
const n = (b: Record<string, unknown>, k: string): number => {
  const v = typeof b[k] === 'number' ? (b[k] as number) : Number(b[k]);
  return Number.isFinite(v) ? v : 0;
};
const bool = (b: Record<string, unknown>, k: string): boolean => b[k] === true;
const num = (settings: Record<string, unknown>, k: string, dflt: number): number =>
  typeof settings[k] === 'number' && Number.isFinite(settings[k] as number) ? (settings[k] as number) : dflt;

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]! * 100) / 100;
}

/** A shape is a template/fingerprint only: bound values, ids and literals are stripped. */
export function sanitizeShape(raw: string): string {
  return raw
    .replace(/'[^']*'/g, '?').replace(/"[^"]*"/g, '?')
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/gi, '?')
    .replace(/=\s*[^\s,)]+/g, '=?')
    .replace(/\b\d+(\.\d+)?\b/g, '?')
    .replace(/\s+/g, ' ').trim().slice(0, 200);
}

async function save(store: Perf57Store, ctx: Perf57Ctx, item: string, kind: string, title: string,
  payload: Record<string, unknown>, status: string) {
  store.require(ctx, item, 'edit');
  return store.saveRecord({ item, kind, title, payload, status,
    links: [{ type: 'carrier', id: '3422' }] });
}

export async function runPerf57(store: Perf57Store, ctx: Perf57Ctx, op: string,
  body: Record<string, unknown>, settings: Record<string, unknown>): Promise<Record<string, unknown>> {
  const def = PERF57_OPS.find((o) => o.op === op);
  if (!def) throw new Error(`unknown operation ${op}`);
  const item = def.item;
  if (op === 'measure-run') {
    const surface = s(body, 'surface') || 'api';
    const projects = n(body, 'projects'); const sites = n(body, 'sites');
    const minProjects = num(settings, 'minProjects', 1000);
    const minSites = num(settings, 'minSites', 1000);
    const minSamples = num(settings, 'minSamples', 30);
    const samples = s(body, 'samplesMs').split(/[,\s]+/).map(Number)
      .filter((v) => Number.isFinite(v) && v >= 0).slice(0, 100000);
    const blockers = [
      projects < minProjects && `projects-below-scale:${projects}<${minProjects}`,
      sites < minSites && `sites-below-scale:${sites}<${minSites}`,
      surface !== 'bundle' && samples.length < minSamples && `samples-below-minimum:${samples.length}<${minSamples}`,
      surface === 'bundle' && n(body, 'bundleKb') <= 0 && 'bundle-size-required',
      !s(body, 'label') && 'label-required',
    ].filter(Boolean) as string[];
    const p50 = percentile(samples, 50); const p95 = percentile(samples, 95);
    const p99 = percentile(samples, 99);
    const baselineP95 = n(body, 'baselineP95Ms');
    const ratio = num(settings, 'regressionRatioPercent', 150);
    const minDelta = num(settings, 'regressionMinDeltaMs', 100);
    const timingRegression = surface !== 'bundle' && p95 !== null && baselineP95 > 0
      && p95 > (baselineP95 * ratio) / 100 && p95 - baselineP95 > minDelta;
    const bundleKb = n(body, 'bundleKb'); const baselineBundleKb = n(body, 'baselineBundleKb');
    const bundleRatio = num(settings, 'bundleRegressionRatioPercent', 110);
    const bundleMinDelta = num(settings, 'bundleMinDeltaKb', 50);
    const bundleRegression = surface === 'bundle' && baselineBundleKb > 0
      && bundleKb > (baselineBundleKb * bundleRatio) / 100 && bundleKb - baselineBundleKb > bundleMinDelta;
    const regression = timingRegression || bundleRegression;
    const channels = Array.isArray(settings.alertChannels)
      ? (settings.alertChannels as string[]).filter((c) => ['in_app', 'email', 'sms', 'whatsapp'].includes(c))
      : ['in_app'];
    const decision = blockers.length ? 'run_blocked_not_proven_at_scale'
      : regression ? 'regression_alert' : 'within_baseline';
    const rec = await save(store, ctx, item, 'measure-run',
      `Perf measure ${surface} ${s(body, 'label')}`,
      { surface, label: s(body, 'label'), projects, sites, sampleCount: samples.length,
        p50, p95, p99, bundleKb: bundleKb || null, baselineP95Ms: baselineP95 || null,
        baselineBundleKb: baselineBundleKb || null, regression, blockers,
        baselineStored: bool(body, 'setBaseline') && !blockers.length,
        alertChannels: regression ? channels : [] },
      decision === 'within_baseline' ? 'done' : 'pending');
    return { decision, surface, label: s(body, 'label'), projects, sites,
      sampleCount: samples.length, p50, p95, p99, bundleKb: bundleKb || null,
      regression, blockers, alertChannels: regression ? channels : [],
      baselineStored: bool(body, 'setBaseline') && !blockers.length, recordId: rec.id };
  }
  // nplus1-analysis
  const threshold = num(settings, 'nplus1Threshold', 5);
  const maxQueries = num(settings, 'maxQueriesPerRequest', 100);
  const maxDbMs = num(settings, 'maxDbMsPerRequest', 2000);
  const mode = settings.budgetMode === 'enforce' ? 'enforce' : 'warn';
  const shapes = s(body, 'shapes').split('\n').map((line) => line.trim()).filter(Boolean)
    .slice(0, 500).map((line) => {
      const [shape = '', count = '0', dbMs = '0'] = line.split('|');
      return { shape: sanitizeShape(shape), count: Math.max(0, Math.trunc(Number(count)) || 0),
        dbMs: Math.max(0, Number(dbMs) || 0) };
    }).filter((x) => x.shape);
  const repeated = shapes.filter((x) => x.count >= threshold);
  const totalQueries = n(body, 'totalQueries') || shapes.reduce((a, x) => a + x.count, 0);
  const totalDbMs = n(body, 'totalDbMs') || shapes.reduce((a, x) => a + x.dbMs, 0);
  const violations = [
    ...repeated.map((x) => ({ kind: 'nplus1', shape: x.shape, count: x.count, threshold })),
    ...(totalQueries > maxQueries ? [{ kind: 'budget_count', count: totalQueries, limit: maxQueries }] : []),
    ...(totalDbMs > maxDbMs ? [{ kind: 'budget_db', dbMs: totalDbMs, limit: maxDbMs }] : []),
  ];
  const decision = !violations.length ? 'within_limits'
    : mode === 'enforce' ? 'budget_enforced_request_rejected' : 'violation_warned';
  const rec = await save(store, ctx, item, 'nplus1-analysis',
    `N+1 analysis ${s(body, 'route') || 'route'}`,
    { route: sanitizeShape(s(body, 'route')), shapes, totalQueries, totalDbMs,
      violations, mode, sensitiveValuesLogged: false },
    decision === 'within_limits' ? 'done' : 'pending');
  return { decision, route: sanitizeShape(s(body, 'route')), shapes, repeated,
    totalQueries, totalDbMs, violations, mode, sensitiveValuesLogged: false, recordId: rec.id };
}
