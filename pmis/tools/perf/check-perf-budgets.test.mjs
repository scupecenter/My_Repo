import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  activeExemption,
  effectiveMode,
  evaluateBundle,
  evaluateLargeData,
  evaluateSlowQueries,
  evaluateVitals,
  measureBundle,
  median,
  renderReport,
} from './check-perf-budgets.mjs';

const config = JSON.parse(readFileSync(new URL('./perf-budgets.json', import.meta.url), 'utf8'));

test('median of runs ignores missing values', () => {
  assert.equal(median([3000, 1000, 2000]), 2000);
  assert.equal(median([null, 100, undefined]), 100);
  assert.equal(median([]), null);
});

test('warn-first: enforcement is downgraded until a baseline is established', () => {
  assert.equal(effectiveMode(config), 'warn');
  assert.equal(effectiveMode({ ...config, mode: 'enforce' }), 'warn');
  assert.equal(
    effectiveMode({ ...config, mode: 'enforce', baseline: { ...config.baseline, established: true } }),
    'enforce',
  );
});

test('documented budgets: LCP <= 2.5s, INP <= 200ms, CLS <= 0.1 on Slow 4G; Slow 3G report-only', () => {
  assert.deepEqual(
    { lcpMs: config.vitalsBudgets.lcpMs, inpMs: config.vitalsBudgets.inpMs, cls: config.vitalsBudgets.cls },
    { lcpMs: 2500, inpMs: 200, cls: 0.1 },
  );
  assert.equal(config.profiles['mid-mobile-slow-4g'].budgeted, true);
  assert.equal(config.profiles['mid-mobile-slow-3g'].budgeted, false);
});

test('vitals verdict uses the median, and report-only profiles are never judged', () => {
  const runs = [
    { route: '/login', profile: 'mid-mobile-slow-4g', lcpMs: 9000, inpMs: 100, cls: 0.02 },
    { route: '/login', profile: 'mid-mobile-slow-4g', lcpMs: 2000, inpMs: 120, cls: 0.03 },
    { route: '/login', profile: 'mid-mobile-slow-4g', lcpMs: 2100, inpMs: 110, cls: 0.01 },
    { route: '/login', profile: 'mid-mobile-slow-3g', lcpMs: 9000, inpMs: 900, cls: 0.9 },
  ];
  const rows = evaluateVitals(config, runs);
  const slow4g = rows.find((r) => r.profile === 'mid-mobile-slow-4g');
  assert.equal(slow4g.metrics.lcpMs, 2100); // one slow outlier does not fail the median
  assert.deepEqual(slow4g.violations, []);
  const slow3g = rows.find((r) => r.profile === 'mid-mobile-slow-3g');
  assert.deepEqual(slow3g.violations, []);
});

test('an unexpired documented exemption suppresses only its metric; expired ones are ignored', () => {
  const today = new Date('2026-12-13T00:00:00Z');
  const cfg = {
    ...config,
    exemptions: [
      { metric: 'lcpMs', profile: 'mid-mobile-slow-4g', route: '/login', reason: 'hero image pending', approvedBy: 'owner', expires: '2027-01-31' },
      { metric: 'inpMs', reason: 'old', approvedBy: 'owner', expires: '2026-01-01' },
    ],
  };
  assert.ok(activeExemption(cfg, 'lcpMs', 'mid-mobile-slow-4g', '/login', today));
  assert.equal(activeExemption(cfg, 'inpMs', 'mid-mobile-slow-4g', '/login', today), null);
  const rows = evaluateVitals(
    cfg,
    [{ route: '/login', profile: 'mid-mobile-slow-4g', lcpMs: 4000, inpMs: 500, cls: 0.01 }],
    today,
  );
  const byMetric = Object.fromEntries(rows[0].violations.map((v) => [v.metric, v.exempted]));
  assert.deepEqual(byMetric, { lcpMs: true, inpMs: false });
});

test('bundle measurement reports raw and gzip; regression needs a baseline', () => {
  const dir = mkdtempSync(join(tmpdir(), 'perf-bundle-'));
  writeFileSync(join(dir, 'app.js'), 'x'.repeat(10_000));
  writeFileSync(join(dir, 'app.css'), 'y'.repeat(2_000));
  const bundle = measureBundle(dir);
  assert.equal(bundle.fileCount, 2);
  assert.equal(bundle.totalBytes, 12_000);
  assert.ok(bundle.totalGzipBytes < bundle.totalBytes);
  // No baseline recorded: reported only, no violation.
  assert.deepEqual(evaluateBundle(config, bundle).violations, []);
  const withBaseline = { ...config, baseline: { ...config.baseline, bundleTotalGzipBytes: 10 } };
  assert.equal(evaluateBundle(withBaseline, bundle).violations.length, 1);
});

test('slow-query report is evidence-only: it reads pg_stat_statements and creates no index', () => {
  const sql = readFileSync(new URL('./slow-query-report.sql', import.meta.url), 'utf8');
  assert.match(sql, /pg_stat_statements/);
  assert.match(sql, /pg_stat_user_indexes/);
  assert.doesNotMatch(sql, /create\s+(unique\s+)?index/i);
});

test('named chunks: entry and ar/en locale chunks measured by name (SKILLS-FIX-20261218-18)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'perf-named-'));
  writeFileSync(join(dir, 'index-abc123.js'), 'x'.repeat(1000));
  writeFileSync(join(dir, 'ar-def456.js'), 'y'.repeat(2000));
  writeFileSync(join(dir, 'en-ghi789.js'), 'z'.repeat(3000));
  writeFileSync(join(dir, 'vendor-jkl012.js'), 'v'.repeat(500));
  const bundle = measureBundle(dir);
  assert.deepEqual(bundle.namedChunks.entry.files, ['index-abc123.js']);
  assert.equal(bundle.namedChunks.entry.bytes, 1000);
  assert.deepEqual(bundle.namedChunks.ar.files, ['ar-def456.js']);
  assert.equal(bundle.namedChunks.ar.bytes, 2000);
  assert.deepEqual(bundle.namedChunks.en.files, ['en-ghi789.js']);
  assert.equal(bundle.namedChunks.en.bytes, 3000);
  assert.ok(bundle.namedChunks.ar.gzipBytes > 0);
  const report = renderReport(config, bundle, { violations: [] }, []);
  assert.match(report, /Named chunks/);
  assert.match(report, /ar-def456\.js/);
});
test('perf budgets run from their own workflow: dispatch, main push and nightly guard the measurement', () => {
  // Performance budgets moved off pull requests into
  // .github/workflows/perf-budgets.yml (owner decision 2026-12-22: 8
  // required checks only on a pull request). The quiet exact-head
  // measurement of one branch is a manual workflow_dispatch of that
  // workflow, which contains only the Performance budgets job, so no
  // perf_only gate in ci.yml is needed or allowed to return. This guard
  // fails if the dispatch, the main-push or nightly trigger, the job, or
  // the measurement steps are removed.
  const wf = readFileSync(new URL('../../../.github/workflows/perf-budgets.yml', import.meta.url), 'utf8');
  assert.match(wf, /^name: Performance budgets$/m);
  assert.match(wf, /workflow_dispatch:/);
  assert.match(wf, /push:\s*\n\s+branches: \[main\]/);
  assert.match(wf, /schedule:\s*\n\s+- cron: /);
  const perfJob = wf.slice(wf.indexOf('\n  perf-budgets:'));
  assert.match(perfJob, /name: Performance budgets \(warn-first\)/);
  // The job runs this guard itself, then measures and evaluates budgets.
  assert.match(perfJob, /node --test tools\/perf\/check-perf-budgets\.test\.mjs/);
  assert.ok(perfJob.split('node tools/perf/check-perf-budgets.mjs').length - 1 >= 2);
  const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(ci, /perf_only/);

test('item 20: large-data budgets are blocking at thousands of sites/projects', () => {
  assert.equal(config.largeData.mode, 'enforce');
  assert.ok(config.largeData.sites >= 5000 && config.largeData.projects >= 2000);
  const over = evaluateLargeData(config, {
    sites: 5000, projects: 2000,
    report: [{ path: '/dashboard', medianMs: 999_999 }, { path: '/sites?limit=50', medianMs: 10 }],
  });
  assert.equal(over.violations.length, 1);
  assert.equal(over.violations[0].path, '/dashboard');
  const ok = evaluateLargeData(config, { sites: 5000, projects: 2000, report: [{ path: '/dashboard', medianMs: 10 }] });
  assert.deepEqual(ok.violations, []);
  // A bigger seed scales the ceiling instead of failing on volume alone.
  const scaled = evaluateLargeData(config, { sites: 50_000, projects: 2000, report: [{ path: '/dashboard', medianMs: config.largeData.budgetsMs['/dashboard'] * 5 }] });
  assert.deepEqual(scaled.violations, []);

test('item 20: slow-query evidence separates N+1 from index candidates', () => {
  const rows = evaluateSlowQueries(config, [
    { query: 'select per-row', calls: 5000, meanMs: 2, totalSharePct: 5 },
    { query: 'select slow scan', calls: 200, meanMs: 80, totalSharePct: 3 },
    { query: 'select fine', calls: 10, meanMs: 1, totalSharePct: 0.1 },
  ]);
  assert.deepEqual(rows.map((r) => r.kind), ['n_plus_one', 'index_candidate']);
