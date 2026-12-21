#!/usr/bin/env node
/**
 * Coverage gate (ARCH46-36). Enforces the thresholds in
 * coverage-thresholds.json against an Istanbul/vitest coverage-summary.json
 * on every carrier that produces one. Qualified blocking: with
 * --require (or COVERAGE_REQUIRE=1) a missing summary fails the gate; without
 * it, a carrier that produces no summary is reported, not silently passed,
 * and any summary that does exist is enforced. A malformed summary always
 * fails. Owner: test/CI carriers. Disabling (removing the CI step or
 * zeroing thresholds) removes the coverage floor; thresholds only rise.
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function evaluateCoverage(summary, thresholds) {
  if (!summary || typeof summary !== 'object' || !summary.total) {
    return ['coverage summary missing or malformed (no total) — refusing a silent pass'];
  }
  const problems = [];
  for (const [metric, min] of Object.entries(thresholds)) {
    const pct = summary.total[metric]?.pct;
    if (typeof pct !== 'number') problems.push(`${metric}: coverage value missing or malformed`);
    else if (pct < min) problems.push(`${metric}: ${pct}% is below the ${min}% threshold`);
  }
  return problems;
}

function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const settings = JSON.parse(readFileSync(join(here, 'coverage-thresholds.json'), 'utf8'));
  const summaryPath = process.argv.find((a) => a.endsWith('.json') && !a.includes('coverage-thresholds'))
    ?? join(here, '..', '..', 'coverage', 'coverage-summary.json');
  const required = process.argv.includes('--require') || process.env.COVERAGE_REQUIRE === '1';
  if (!existsSync(summaryPath)) {
    if (required) {
      console.error(`coverage gate FAILED: required summary not found at ${summaryPath}`);
      process.exit(1);
    }
    console.log(`coverage gate: no summary at ${summaryPath} on this carrier (qualified gate; set COVERAGE_REQUIRE=1 where coverage is produced)`);
    return;
  }
  let summary;
  try { summary = JSON.parse(readFileSync(summaryPath, 'utf8')); }
  catch (e) { console.error(`coverage gate FAILED: summary is not valid JSON (${e.message})`); process.exit(1); }
  const problems = evaluateCoverage(summary, settings.thresholds);
  if (problems.length) {
    console.error('coverage gate FAILED:');
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log(`coverage gate ok: ${JSON.stringify(settings.thresholds)} met by ${summaryPath}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
