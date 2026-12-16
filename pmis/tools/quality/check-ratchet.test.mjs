// Real tests for the shrink-only ratchet gate: each mode is run as a child
// process against fixture reports in a temp directory, asserting exit codes
// for at-baseline (pass), above-baseline (fail) and missing-report (fail).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));

function fixtureDir() {
  const dir = mkdtempSync(join(tmpdir(), 'ratchet-'));
  cpSync(join(here, 'check-ratchet.mjs'), join(dir, 'check-ratchet.mjs'));
  cpSync(join(here, 'ratchet-baseline.json'), join(dir, 'ratchet-baseline.json'));
  return dir;
}

function run(dir, args = []) {
  try {
    const out = execFileSync('node', [join(dir, 'check-ratchet.mjs'), ...args], { encoding: 'utf8' });
    return { code: 0, out };
  } catch (error) {
    return { code: error.status, out: `${error.stdout ?? ''}${error.stderr ?? ''}` };
  }
}

function writeQualityReports(dir, { knipExports = 18, clones = 10 } = {}) {
  const reports = join(dir, 'quality-reports');
  mkdirSync(join(reports, 'jscpd'), { recursive: true });
  const issue = { file: 'pmis/apps/api/src/x.ts', files: [], dependencies: [], unlisted: [], unresolved: [],
    exports: Array.from({ length: knipExports }, (_, i) => ({ name: `e${i}` })),
    types: Array.from({ length: 18 }, (_, i) => ({ name: `t${i}` })),
    duplicates: Array.from({ length: 4 }, (_, i) => ({ name: `d${i}` })) };
  writeFileSync(join(reports, 'knip.json'), JSON.stringify({ issues: [issue] }));
  writeFileSync(join(reports, 'jscpd', 'jscpd-report.json'), JSON.stringify({
    duplicates: Array.from({ length: clones }, () => ({})),
    statistics: { total: { duplicatedLines: 159, percentage: 0.0589 } },
  }));
  writeFileSync(join(reports, 'spectral.json'), '[]');
}

test('at-baseline Knip/jscpd/Spectral reports pass', () => {
  const dir = fixtureDir();
  writeQualityReports(dir);
  const { code, out } = run(dir);
  assert.equal(code, 0, out);
  assert.match(out, /Ratchet gate passed/);
});

test('one new Knip export above baseline fails', () => {
  const dir = fixtureDir();
  writeQualityReports(dir, { knipExports: 19 });
  const { code, out } = run(dir);
  assert.equal(code, 1, out);
  assert.match(out, /knip\.exports: measured=19 baseline=18/);
});

test('one new jscpd clone above baseline fails', () => {
  const dir = fixtureDir();
  writeQualityReports(dir, { clones: 11 });
  const { code, out } = run(dir);
  assert.equal(code, 1, out);
  assert.match(out, /jscpd\.clones: measured=11 baseline=10/);
});

test('missing reports fail instead of counting as zero', () => {
  const dir = fixtureDir();
  const { code, out } = run(dir);
  assert.equal(code, 1, out);
  assert.match(out, /report missing/);
});

function writeSonarReports(dir, { total = 0, coverage = '42.5' } = {}) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'measures.json'), JSON.stringify({ component: { measures: [
    { metric: 'bugs', value: '0' }, { metric: 'vulnerabilities', value: '0' },
    { metric: 'code_smells', value: '0' }, { metric: 'security_hotspots', value: '0' },
    { metric: 'duplicated_lines_density', value: '1.0' }, { metric: 'coverage', value: coverage },
  ] } }));
  writeFileSync(join(dir, 'issues.json'), JSON.stringify({ total, issues: [] }));
}

test('Sonar at baseline with measured coverage passes', () => {
  const dir = fixtureDir();
  const sonar = join(dir, 'sonar-reports');
  writeSonarReports(sonar);
  const { code, out } = run(dir, ['--sonar', sonar]);
  assert.equal(code, 0, out);
});

test('Sonar new issue fails', () => {
  const dir = fixtureDir();
  const sonar = join(dir, 'sonar-reports');
  writeSonarReports(sonar, { total: 1 });
  const { code, out } = run(dir, ['--sonar', sonar]);
  assert.equal(code, 1, out);
  assert.match(out, /sonar\.totalIssues: measured=1 baseline=0/);
});

test('Sonar coverage 0.0 (lcov unwired) fails', () => {
  const dir = fixtureDir();
  const sonar = join(dir, 'sonar-reports');
  writeSonarReports(sonar, { coverage: '0.0' });
  const { code, out } = run(dir, ['--sonar', sonar]);
  assert.equal(code, 1, out);
  assert.match(out, /sonar\.coverage/);
});

function owaspReport(dir, dependencies) {
  const file = join(dir, 'dependency-check-report.json');
  writeFileSync(file, JSON.stringify({ dependencies }));
  return file;
}
const vuln = (name, score) => ({ name, cvssv3: { baseScore: score } });

test('OWASP known exceljs findings at allowance pass, other packages clean', () => {
  const dir = fixtureDir();
  const file = owaspReport(dir, [
    { fileName: 'exceljs-4.4.0.tgz', vulnerabilities: Array.from({ length: 12 }, (_, i) => vuln(`CVE-TEST-${i}`, 7.5)) },
    { fileName: 'lodash-4.0.0.tgz', vulnerabilities: [vuln('CVE-TEST-LOW', 5.0)] },
  ]);
  const { code, out } = run(dir, ['--owasp', file]);
  assert.equal(code, 0, out);
});

test('OWASP new high-severity package fails', () => {
  const dir = fixtureDir();
  const file = owaspReport(dir, [
    { fileName: 'evil-1.0.0.tgz', vulnerabilities: [vuln('CVE-TEST-9999', 9.8)] },
  ]);
  const { code, out } = run(dir, ['--owasp', file]);
  assert.equal(code, 1, out);
  assert.match(out, /evil-1\.0\.0\.tgz CVE-TEST-9999 CVSS 9\.8/);
});

test('OWASP exceljs findings above the known allowance fail', () => {
  const dir = fixtureDir();
  const file = owaspReport(dir, [
    { fileName: 'exceljs-4.4.0.tgz', vulnerabilities: Array.from({ length: 13 }, (_, i) => vuln(`CVE-TEST-${i}`, 8.0)) },
  ]);
  const { code, out } = run(dir, ['--owasp', file]);
  assert.equal(code, 1, out);
  assert.match(out, /owasp\.exceljsKnownVulnerabilities: measured=13 baseline=12/);
});
