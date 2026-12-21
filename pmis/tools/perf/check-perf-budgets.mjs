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
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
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
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else {
        const buf = readFileSync(p);
        files.push({ path: relative(dir, p), bytes: buf.length, gzipBytes: gzipSync(buf).length });
      }
    }
  };
  walk(dir);
  files.sort((a, b) => b.gzipBytes - a.gzipBytes);
  return {
    fileCount: files.length,
    totalBytes: files.reduce((n, f) => n + f.bytes, 0),
    totalGzipBytes: files.reduce((n, f) => n + f.gzipBytes, 0),
    largest: files.slice(0, 15),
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
 * Architecture item 20: judge a large-data report ({sites, projects, report:[{path,medianMs}]})
 * from large-data-perf.test.ts. Blocking by design: a run below the thousands scale, a missing
 * path, or a median over budget is a violation (exemptions still apply per path). This is the
 * gate that replaces "proven at 1000 sites, report-only above that".
 */
export function evaluateLargeData(config, report, today = new Date()) {
  const ld = config.largeData ?? {};
  const budget = ld.medianBudgetMs ?? 2000;
  const violations = [];
  const sites = report?.sites ?? 0;
  const projects = report?.projects ?? 0;
  if (sites < (ld.minSites ?? 5000)) violations.push({ metric: 'largeData.sites', value: sites, budget: ld.minSites ?? 5000, exempted: false });
  if (projects < (ld.minProjects ?? 2000)) violations.push({ metric: 'largeData.projects', value: projects, budget: ld.minProjects ?? 2000, exempted: false });
  const byPath = new Map((report?.report ?? []).map((r) => [r.path, r.medianMs]));
  for (const path of ld.paths ?? []) {
    const value = byPath.get(path);
    if (typeof value !== 'number') {
      violations.push({ metric: `largeData:${path}`, value: null, budget, exempted: false });
    } else if (value > budget) {
      const ex = activeExemption(config, 'largeDataMedianMs', undefined, path, today);
      violations.push({ metric: `largeData:${path}`, value, budget, exempted: ex !== null, exemption: ex });
    }
  }
  return { sites, projects, budgetMs: budget, violations };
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
  const largeDataPath = arg('--large-data', null);

  const bundle = bundleDir && existsSync(bundleDir) ? measureBundle(bundleDir) : null;
  if (bundleDir && !bundle) console.log(`::warning::bundle directory not found: ${bundleDir} (skipped)`);
  const bundleEval = bundle ? evaluateBundle(config, bundle) : { violations: [] };

  let runs = [];
  if (vitalsPath && existsSync(vitalsPath)) runs = JSON.parse(readFileSync(vitalsPath, 'utf8'));
  else if (vitalsPath) console.log(`::warning::vitals file not found: ${vitalsPath} (skipped)`);
  const vitalsRows = evaluateVitals(config, runs);

  let largeDataEval = null;
  if (largeDataPath && existsSync(largeDataPath)) {
    largeDataEval = evaluateLargeData(config, JSON.parse(readFileSync(largeDataPath, 'utf8')));
    console.log(`Large data: ${largeDataEval.sites} sites, ${largeDataEval.projects} projects, median budget ${largeDataEval.budgetMs} ms, ${largeDataEval.violations.filter((v) => !v.exempted).length} open violation(s).`);
  } else if (largeDataPath) {
    console.error(`large-data report not found: ${largeDataPath}`);
    process.exit(1);
  }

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
  if (open.length > 0 && effectiveMode(config) === 'enforce') {
    console.error(`perf budgets enforced and ${open.length} violation(s) are not exempted`);
    process.exit(1);
  }
  if (open.length > 0) console.log('warn-first mode: over-budget results warn only and do not block the merge.');
  // Item 20: an explicitly supplied large-data report is judged blocking, even in warn mode:
  // the run is opt-in and thousands-scale, so a breach must fail, not warn.
  const ldOpen = (largeDataEval?.violations ?? []).filter((v) => !v.exempted);
  for (const v of ldOpen) console.error(`large-data budget breach: ${v.metric} = ${v.value} (budget ${v.budget})`);
  if (ldOpen.length > 0) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
