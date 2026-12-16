// Shrink-only ratchet gate for Knip, jscpd, Spectral, SonarQube and OWASP
// Dependency-Check. Advisory measurement ended 2026-12-16: the baseline in
// ratchet-baseline.json was measured on main, and any count above its
// baseline now fails the job. When a fix lowers a count, lower the baseline
// in the same pull request; never raise a baseline to make a run pass.
//
// Usage:
//   node check-ratchet.mjs                 Knip + jscpd + Spectral reports
//   node check-ratchet.mjs --sonar <dir>   SonarQube measures/issues export
//   node check-ratchet.mjs --owasp <file>  Dependency-Check JSON report
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const baseline = JSON.parse(readFileSync(join(here, 'ratchet-baseline.json'), 'utf8'));
const problems = [];
const notes = [];

function check(label, measured, limit) {
  if (measured === undefined || measured === null || Number.isNaN(measured)) {
    problems.push(`${label}: not measured (missing or unparseable report value)`);
  } else if (measured > limit) {
    problems.push(`${label}: measured=${measured} baseline=${limit} (new findings; fix them or, if a fix lowered another count, lower that baseline — never raise this one)`);
  } else {
    notes.push(`${label}: ${measured} <= baseline ${limit}${measured < limit ? ' (improved; lower the baseline in this pull request)' : ''}`);
  }
}

function readJson(path, label) {
  if (!existsSync(path)) {
    problems.push(`${label}: report missing at ${path}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    problems.push(`${label}: report unparseable at ${path}: ${error.message}`);
    return null;
  }
}

const mode = process.argv[2];

if (mode === '--sonar') {
  const dir = process.argv[3] ?? 'sonar-reports';
  const measuresDoc = readJson(join(dir, 'measures.json'), 'SonarQube measures');
  const issuesDoc = readJson(join(dir, 'issues.json'), 'SonarQube issues');
  const measures = {};
  for (const m of measuresDoc?.component?.measures ?? []) measures[m.metric] = Number(m.value);
  check('sonar.totalIssues', issuesDoc?.total, baseline.sonar.totalIssues);
  check('sonar.bugs', measures.bugs, baseline.sonar.bugs);
  check('sonar.vulnerabilities', measures.vulnerabilities, baseline.sonar.vulnerabilities);
  check('sonar.codeSmells', measures.code_smells, baseline.sonar.codeSmells);
  check('sonar.securityHotspots', measures.security_hotspots, baseline.sonar.security_hotspots);
  check('sonar.duplicatedLinesDensity', measures.duplicated_lines_density, baseline.sonar.duplicatedLinesDensity);
  // Coverage must be measured, not the old structural 0.0 from an unwired
  // lcov path: the sonar job generates lcov from the real test suites and
  // sonar.javascript.lcov.reportPaths points at it.
  if (!(measures.coverage > 0)) {
    problems.push(`sonar.coverage: measured=${measures.coverage ?? 'missing'} (lcov is not reaching SonarQube; coverage must be a real measured value above 0)`);
  } else {
    notes.push(`sonar.coverage: ${measures.coverage} (measured from lcov)`);
  }
} else if (mode === '--owasp') {
  const report = readJson(process.argv[3] ?? 'owasp-reports/dependency-check-report.json', 'OWASP Dependency-Check');
  const threshold = baseline.owasp.failCvssAtOrAbove;
  let exceljsHits = 0;
  for (const dep of report?.dependencies ?? []) {
    for (const vuln of dep.vulnerabilities ?? []) {
      const score = vuln.cvssv3?.baseScore ?? vuln.cvssv2?.score ?? 0;
      if (score < threshold) continue;
      const name = `${dep.fileName ?? ''} ${dep.filePath ?? ''}`.toLowerCase();
      if (name.includes('exceljs')) {
        exceljsHits += 1;
      } else {
        problems.push(`owasp: ${dep.fileName ?? dep.filePath} ${vuln.name} CVSS ${score} >= ${threshold} (new high-severity dependency vulnerability)`);
      }
    }
  }
  check('owasp.exceljsKnownVulnerabilities', exceljsHits, baseline.owasp.knownExceljsVulnerabilitiesAtOrAboveThreshold);
} else {
  const reports = join(here, 'quality-reports');
  const knip = readJson(join(reports, 'knip.json'), 'Knip');
  const knipIssues = Array.isArray(knip?.issues) ? knip.issues : [];
  const knipCount = (key) => knipIssues.reduce((n, issue) => n + (Array.isArray(issue[key]) ? issue[key].length : 0), 0);
  for (const key of Object.keys(baseline.knip)) check(`knip.${key}`, knip ? knipCount(key) : undefined, baseline.knip[key]);

  const jscpd = readJson(join(reports, 'jscpd', 'jscpd-report.json'), 'jscpd');
  check('jscpd.clones', jscpd ? (jscpd.duplicates ?? []).length : undefined, baseline.jscpd.clones);
  check('jscpd.duplicatedLines', jscpd?.statistics?.total?.duplicatedLines, baseline.jscpd.duplicatedLines);
  check('jscpd.duplicatedPercentage', jscpd?.statistics?.total?.percentage, baseline.jscpd.duplicatedPercentage);

  const spectral = readJson(join(reports, 'spectral.json'), 'Spectral');
  const sev = { 0: 'errors', 1: 'warnings' };
  for (const key of Object.keys(baseline.spectral)) {
    check(`spectral.${key}`, Array.isArray(spectral) ? spectral.filter((i) => sev[i.severity] === key).length : undefined, baseline.spectral[key]);
  }
}

for (const note of notes) console.log(note);
if (problems.length) {
  console.error(`Ratchet gate FAILED (${problems.length}):`);
  for (const problem of problems) console.error(`- ${problem}`);
  process.exit(1);
}
console.log('Ratchet gate passed: no count above its shrink-only baseline.');
