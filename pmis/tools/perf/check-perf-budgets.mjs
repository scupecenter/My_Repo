#!/usr/bin/env node
/**
 * Performance budgets, warn-first (docs/ops/perf-budgets.md).
 *
 * Measures the built web bundle (raw + gzip, total and largest assets) and
 * evaluates Web Vitals runs (LCP / INP / CLS, median of runs per profile and
 * route) against perf-budgets.json.
 *
 * Fairness rules, by design:
 * - mode "warn" never fails the process; over-budget results are warnings.
 * - mode "enforce" only fails when baseline.established is true. Without an
 *   established baseline it is downgraded to warn, so no merge is blocked
 *   before a baseline exists.
 * - A documented, unexpired exemption (reason + approvedBy + expires)
 *   suppresses exactly the metric/profile/route it names. Expired or
 *   incomplete exemptions are ignored.
 * - Report-only profiles (budgeted: false, e.g. Slow 3G) are measured and
 *   printed, never judged.
 *
 * Usage:
 *   node tools/perf/check-perf-budgets.mjs \
 *     [--config tools/perf/perf-budgets.json] \
 *     [--bundle-dir apps/web/dist] \
 *     [--vitals apps/web/test-results/perf-vitals.json] \
 *     [--out perf-report.md] [--json-out perf-report.json]
 */
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';

export function median(xs) {
  const s = [...xs].filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (s.length === 0) return null;
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Effective mode: enforcement is impossible before a baseline exists. */
export function effectiveMode(config) {
  if (config.mode === 'enforce' && config.baseline?.established === true) return 'enforce';
  return 'warn';
}

export function activeExemption(config, metric, profile, route, today = new Date()) {
  const day = today.toISOString().slice(0, 10);
  return (config.exemptions ?? []).find(
    (e) =>
      e.metric === metric &&
      (e.profile === undefined || e.profile === profile) &&
      (e.route === undefined || e.route === route) &&
      typeof e.reason === 'string' && e.reason.length > 0 &&
      typeof e.approvedBy === 'string' && e.approvedBy.length > 0 &&
      typeof e.expires === 'string' && e.expires >= day,
  ) ?? null;
}

/** Walk a build output directory; report raw/gzip bytes per file and totals. */
export function measureBundle(dir) {
  const files = [];
  const walk = (d) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.isFile()) {
        // One descriptor: fstat and read the same open file, never stat-then-read by path.
        const fd = openSync(p, 'r');
        try {
          if (!fstatSync(fd).isFile()) continue;
          const buf = readFileSync(fd);
          files.push({ path: relative(dir, p), bytes: buf.length, gzipBytes: gzipSync(buf).length });
        } finally {
          closeSync(fd);
        }
      }
    }
  };
  walk(dir);
  files.sort((a, b) => b.gzipBytes - a.gzipBytes);
  // SKILLS-FIX-20261218-18: the entry chunk and the two locale catalogue
  // chunks are named explicitly, so a build measurement proves the entry
  // size on /login and that ar/en ship as their own lazy chunks (neither
  // catalogue inside the entry), instead of leaving both to the largest-15
  // list where a locale chunk could hide below the cut.
  const named = (re) => files.filter((f) => re.test(f.path.split('/').pop()));
  const sum = (xs) => ({
    files: xs.map((f) => f.path),
    bytes: xs.reduce((n, f) => n + f.bytes, 0),
    gzipBytes: xs.reduce((n, f) => n + f.gzipBytes, 0),
  });
  return {
    fileCount: files.length,
    totalBytes: files.reduce((n, f) => n + f.bytes, 0),
    totalGzipBytes: files.reduce((n, f) => n + f.gzipBytes, 0),
    largest: files.slice(0, 15),
    namedChunks: {
      entry: sum(named(/^index-[^/]+\.js$/)),
      ar: sum(named(/^ar-[^/]+\.js$/)),
      en: sum(named(/^en-[^/]+\.js$/)),
    },
  };
}

/**
 * Evaluate vitals runs: [{ route, profile, lcpMs, inpMs, cls }].
 * Returns one row per route+profile with medians and budget verdicts.
 */
export function evaluateVitals(config, runs, today = new Date()) {
  const budgets = config.vitalsBudgets;
  const groups = new Map();
  for (const r of runs) {
    const key = `${r.profile}\n${r.route}`;
    if (!groups.has(key)) groups.set(key, { profile: r.profile, route: r.route, runs: [] });
    groups.get(key).runs.push(r);
  }
  const rows = [];
  for (const g of groups.values()) {
    const budgeted = config.profiles?.[g.profile]?.budgeted === true;
    const row = { profile: g.profile, route: g.route, runs: g.runs.length, budgeted, metrics: {}, violations: [] };
    for (const metric of ['lcpMs', 'inpMs', 'cls']) {
      const value = median(g.runs.map((r) => r[metric]));
      row.metrics[metric] = value;
      if (!budgeted || value === null) continue;
      if (value > budgets[metric]) {
        const ex = activeExemption(config, metric, g.profile, g.route, today);
        row.violations.push({ metric, value, budget: budgets[metric], exempted: ex !== null, exemption: ex });
      }
    }
    rows.push(row);
  }
  rows.sort((a, b) => a.profile.localeCompare(b.profile) || a.route.localeCompare(b.route));
  return rows;
}

export function evaluateBundle(config, bundle, today = new Date()) {
  const baseline = config.baseline?.bundleTotalGzipBytes;
  if (typeof baseline !== 'number' || baseline <= 0) {
    return { baselineGzipBytes: null, regressionPct: null, violations: [] };
  }
  const regressionPct = ((bundle.totalGzipBytes - baseline) / baseline) * 100;
  const violations = [];
  if (regressionPct > (config.bundle?.regressionWarnPct ?? 10)) {
    const ex = activeExemption(config, 'bundleTotalGzipBytes', undefined, undefined, today);
    violations.push({
      metric: 'bundleTotalGzipBytes',
      value: bundle.totalGzipBytes,
      budget: Math.round(baseline * (1 + (config.bundle?.regressionWarnPct ?? 10) / 100)),
      regressionPct,
      exempted: ex !== null,
      exemption: ex,
    });
  }
  return { baselineGzipBytes: baseline, regressionPct, violations };
}

/**
 * Large-data budgets (item 20): thousands of sites/projects, median timings
 * from apps/api/test/large-data-perf.test.ts. Blocking by design
 * (largeData.mode "enforce"): unlike the web budgets these numbers are
 * explicit ceilings, so no baseline wait applies. A documented exemption
 * (metric = path) suppresses exactly that path. Budgets scale linearly when
 * the run seeded more than the configured counts.
 */
export function evaluateLargeData(config, report, today = new Date()) {
  const ld = config.largeData ?? {};
  const budgets = ld.budgetsMs ?? {};
  const scale = Math.max(1, (report?.sites ?? 0) / (ld.sites || 5000), (report?.projects ?? 0) / (ld.projects || 2000));
  const rows = [];
  const violations = [];
  for (const r of report?.report ?? []) {
    const budget = typeof budgets[r.path] === 'number' ? Math.round(budgets[r.path] * scale) : null;
    const row = { path: r.path, medianMs: r.medianMs, budgetMs: budget, over: budget !== null && r.medianMs > budget };
    rows.push(row);
    if (row.over) {
      const ex = activeExemption(config, r.path, undefined, undefined, today);
      violations.push({ metric: r.path, path: r.path, value: r.medianMs, budget, exempted: ex !== null, exemption: ex });
    }
  }
  return { mode: ld.mode === 'enforce' ? 'enforce' : 'warn', scale, rows, violations };
}

/**
 * Classify measured statements (slow-query-report.sql / pg_stat_statements):
 * an index candidate is slow per call; an N+1 candidate is fast per call but
 * called so often it owns a real share of total time. No index is ever
 * created from this alone: docs/ops/perf-budgets.md acceptance still applies.
 */
export function evaluateSlowQueries(config, statements) {
  const idx = config.slowQuery?.candidateThresholds ?? {};
  const n1 = config.slowQuery?.nPlusOneThresholds ?? {};
  const out = [];
  for (const s of statements ?? []) {
    if (s.calls >= (n1.minCalls ?? 1000) && s.meanMs <= (n1.maxMeanExecMs ?? 5) && s.totalSharePct >= (n1.minTotalExecSharePct ?? 1)) {
      out.push({ ...s, kind: 'n_plus_one', action: 'batch or join at the caller; do not add an index' });
    } else if (s.calls >= (idx.minCalls ?? 100) && s.meanMs >= (idx.minMeanExecMs ?? 50) && s.totalSharePct >= (idx.minTotalExecSharePct ?? 1)) {
      out.push({ ...s, kind: 'index_candidate', action: 'EXPLAIN (ANALYZE, BUFFERS) before/after plus write-cost measurement, per docs/ops/perf-budgets.md' });
    }
  }
  return out;
}

const kb = (n) => `${(n / 1024).toFixed(1)} KiB`;

export function renderReport(config, bundle, bundleEval, vitalsRows) {
  const mode = effectiveMode(config);
  const lines = [
    '# Performance budgets (warn-first)',
    '',
    `Mode: **${mode}**${config.mode === 'enforce' && mode === 'warn' ? ' (enforce requested but no established baseline yet, downgraded to warn)' : ''}. ` +
      `Baseline established: **${config.baseline?.established === true}**.`,
    '',
  ];
  if (bundle) {
    lines.push('## Bundle', '', `Files: ${bundle.fileCount}. Total: ${kb(bundle.totalBytes)} raw, **${kb(bundle.totalGzipBytes)} gzip**.`, '');
    if (bundleEval.baselineGzipBytes) {
      lines.push(`Baseline total gzip: ${kb(bundleEval.baselineGzipBytes)}; change: ${bundleEval.regressionPct.toFixed(1)}%.`, '');
    } else {
      lines.push('No bundle baseline recorded yet: sizes are reported only (see docs/ops/perf-budgets.md for how the baseline is set).', '');
    }
    lines.push('| Asset | Raw | Gzip |', '|---|---|---|');
    for (const f of bundle.largest) lines.push(`| ${f.path} | ${kb(f.bytes)} | ${kb(f.gzipBytes)} |`);
    lines.push('');
    if (bundle.namedChunks) {
      lines.push('Named chunks (entry on first paint; ar/en lazy locale catalogues):', '');
      lines.push('| Chunk | Files | Raw | Gzip |', '|---|---|---|---|');
      for (const [name, c] of Object.entries(bundle.namedChunks)) {
        lines.push(`| ${name} | ${c.files.join(', ') || 'MISSING'} | ${kb(c.bytes)} | ${kb(c.gzipBytes)} |`);
      }
      lines.push('');
    }
  }
  if (vitalsRows.length > 0) {
    const b = config.vitalsBudgets;
    lines.push(
      '## Web Vitals (median of runs)',
      '',
      `Budgets on budgeted profiles: LCP <= ${b.lcpMs} ms, INP <= ${b.inpMs} ms, CLS <= ${b.cls}. Report-only profiles are never judged.`,
      '',
      '| Profile | Route | Runs | LCP ms | INP ms | CLS | Verdict |',
      '|---|---|---|---|---|---|---|',
    );
    for (const r of vitalsRows) {
      const open = r.violations.filter((v) => !v.exempted);
      const verdict = !r.budgeted
        ? 'report-only'
        : open.length > 0
          ? `over budget: ${open.map((v) => v.metric).join(', ')}`
          : r.violations.length > 0
            ? 'over budget, exempted (documented)'
            : 'within budget';
      const fmt = (v, d = 0) => (v === null ? 'n/a' : v.toFixed(d));
      lines.push(`| ${r.profile} | ${r.route} | ${r.runs} | ${fmt(r.metrics.lcpMs)} | ${fmt(r.metrics.inpMs)} | ${fmt(r.metrics.cls, 3)} | ${verdict} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

export function main() {
  const configPath = arg('--config', 'tools/perf/perf-budgets.json');
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  const bundleDir = arg('--bundle-dir', null);
  const vitalsPath = arg('--vitals', null);

  const bundle = bundleDir && existsSync(bundleDir) ? measureBundle(bundleDir) : null;
  if (bundleDir && !bundle) console.log(`::warning::bundle directory not found: ${bundleDir} (skipped)`);
  const bundleEval = bundle ? evaluateBundle(config, bundle) : { violations: [] };
  if (bundle?.namedChunks) {
    for (const [name, c] of Object.entries(bundle.namedChunks)) {
      if (c.files.length === 0) console.log(`::warning::perf bundle: named chunk missing: ${name} (entry/ar/en must ship as separate chunks)`);
    }
  }

  let runs = [];
  if (vitalsPath && existsSync(vitalsPath)) runs = JSON.parse(readFileSync(vitalsPath, 'utf8'));
  else if (vitalsPath) console.log(`::warning::vitals file not found: ${vitalsPath} (skipped)`);
  const vitalsRows = evaluateVitals(config, runs);

  const largeDataPath = arg('--large-data', null);
  let largeDataEval = null;
  if (largeDataPath && existsSync(largeDataPath)) {
    largeDataEval = evaluateLargeData(config, JSON.parse(readFileSync(largeDataPath, 'utf8')));
    for (const row of largeDataEval.rows) {
      console.log(`[large-data] ${row.path} median ${row.medianMs} ms (budget ${row.budgetMs ?? 'none'} ms)${row.over ? ' OVER BUDGET' : ''}`);
    }
  } else if (largeDataPath) console.log(`::warning::large-data report not found: ${largeDataPath} (skipped)`);

  const report = renderReport(config, bundle, bundleEval, vitalsRows);
  console.log(report);
  const out = arg('--out', null);
  if (out) writeFileSync(out, report);
  const jsonOut = arg('--json-out', null);
  if (jsonOut) {
    writeFileSync(jsonOut, JSON.stringify({ mode: effectiveMode(config), bundle, bundleEval, vitalsRows, largeDataEval }, null, 2));
  }

  const open = [
    ...bundleEval.violations.filter((v) => !v.exempted),
    ...vitalsRows.flatMap((r) => r.violations.filter((v) => !v.exempted)),
  ];
  for (const v of open) {
    console.log(`::warning::perf budget over: ${v.metric} = ${v.value} (budget ${v.budget})`);
  }
  const largeOpen = (largeDataEval?.violations ?? []).filter((v) => !v.exempted);
  for (const v of largeOpen) {
    console.log(`::warning::large-data budget over: ${v.path} median ${v.value} ms (budget ${v.budget} ms)`);
  }
  if (largeOpen.length > 0 && largeDataEval.mode === 'enforce') {
    console.error(`large-data budgets enforced and ${largeOpen.length} path(s) are over budget at thousands of sites/projects`);
    process.exit(1);
  }
  if (open.length > 0 && effectiveMode(config) === 'enforce') {
    console.error(`perf budgets enforced and ${open.length} violation(s) are not exempted`);
    process.exit(1);
  }
  if (open.length > 0) console.log('warn-first mode: over-budget results warn only and do not block the merge.');
}

if (import.meta.url === `file://${process.argv[1]}`) main();
