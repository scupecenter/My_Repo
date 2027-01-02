// Real tests for the shrink-only ratchet gate: each mode is run as a child
// process against fixture reports in a temp directory, asserting exit codes
// for at-baseline (pass), above-baseline (fail), missing-report (fail), and
// the fail-closed measurement checks (uncounted Knip issue types, a jscpd
// report with no duplicates array, Spectral info/hint findings, empty or
// exception-carrying OWASP scans, suppressed OWASP findings above their
// explicit limit, lookalike packages spending the exceljs allowance, and
// SonarQube coverage below its explicit minimum).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, cpSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const baseline = JSON.parse(readFileSync(join(here, 'ratchet-baseline.json'), 'utf8'));

function fixtureDir() {
  const dir = mkdtempSync(join(tmpdir(), 'ratchet-'));
  cpSync(join(here, 'check-ratchet.mjs'), join(dir, 'check-ratchet.mjs'));
  cpSync(join(here, 'ratchet-baseline.json'), join(dir, 'ratchet-baseline.json'));
  return dir;
}

function run(dir, args = []) {
  try {
    const out = execFileSync('node', [join(dir, 'check-ratchet.mjs'), ...args],
      { encoding: 'utf8', env: { ...process.env, RATCHET_ANNOTATIONS: '0' } });
    return { code: 0, out };
  } catch (error) {
    return { code: error.status, out: `${error.stdout ?? ''}${error.stderr ?? ''}` };
  }
}

// One Knip issue entry carrying every baselined issue type at its baseline
// count, exactly as the real JSON reporter emits every key per entry.
function writeQualityReports(dir, { knipOverrides = {}, extraKnipKeys = {}, suppressed = [], spectral = [] } = {}) {
  const reports = join(dir, 'quality-reports');
  mkdirSync(join(reports, 'jscpd'), { recursive: true });
  const issue = { file: 'pmis/apps/api/src/x.ts' };
  for (const [key, count] of Object.entries(baseline.knip)) {
    if (key === 'suppressed') continue;
    const n = knipOverrides[key] ?? count;
    issue[key] = Array.from({ length: n }, (_, i) => ({ name: `${key}-${i}` }));
  }
  Object.assign(issue, extraKnipKeys);
  writeFileSync(join(reports, 'knip.json'), JSON.stringify({ issues: [issue], suppressed }));
  writeFileSync(join(reports, 'jscpd', 'jscpd-report.json'), JSON.stringify({
    duplicates: Array.from({ length: baseline.jscpd.clones }, () => ({})),
    statistics: { total: { duplicatedLines: baseline.jscpd.duplicatedLines, percentage: baseline.jscpd.duplicatedPercentage } },
  }));
  writeFileSync(join(reports, 'spectral.json'), JSON.stringify(spectral));
}

test('at-baseline Knip (every issue type)/jscpd/Spectral reports pass', () => {
  const dir = fixtureDir();
  writeQualityReports(dir);
  const { code, out } = run(dir);
  assert.equal(code, 0, out);
  assert.match(out, /knip\.devDependencies: 1 <= baseline 1/);
  assert.match(out, /Ratchet gate passed/);
});

test('one new Knip export above baseline fails', () => {
  const dir = fixtureDir();
  writeQualityReports(dir, { knipOverrides: { exports: baseline.knip.exports + 1 } });
  const { code, out } = run(dir);
  assert.equal(code, 1, out);
  assert.match(out, new RegExp(`knip\\.exports: measured=${baseline.knip.exports + 1} baseline=${baseline.knip.exports}`));
  // The failure names the findings (file:name) and fixture runs emit no
  // workflow annotations that would pollute the real check run.
  assert.match(out, /pmis\/apps\/api\/src\/x\.ts:exports-0/);
  assert.doesNotMatch(out, /::error::/);
});

test('one new unused devDependency above baseline fails (previously uncounted)', () => {
  const dir = fixtureDir();
  writeQualityReports(dir, { knipOverrides: { devDependencies: baseline.knip.devDependencies + 1 } });
  const { code, out } = run(dir);
  assert.equal(code, 1, out);
  assert.match(out, /knip\.devDependencies: measured=2 baseline=1/);
});

test('a Knip issue type with no baseline entry fails instead of passing uncounted', () => {
  const dir = fixtureDir();
  writeQualityReports(dir, { extraKnipKeys: { classMembers: [{ name: 'm' }] } });
  const { code, out } = run(dir);
  assert.equal(code, 1, out);
  assert.match(out, /knip\.classMembers: issue type present in the report but missing from ratchet-baseline\.json/);
});

test('a suppressed Knip issue above the zero baseline fails', () => {
  const dir = fixtureDir();
  writeQualityReports(dir, { suppressed: [{ file: 'x.ts' }] });
  const { code, out } = run(dir);
  assert.equal(code, 1, out);
  assert.match(out, /knip\.suppressed: measured=1 baseline=0/);
});

test('one new jscpd clone above baseline fails', () => {
  const dir = fixtureDir();
  writeQualityReports(dir);
  const reports = join(dir, 'quality-reports', 'jscpd', 'jscpd-report.json');
  const jscpd = JSON.parse(readFileSync(reports, 'utf8'));
  jscpd.duplicates.push({});
  writeFileSync(reports, JSON.stringify(jscpd));
  const { code, out } = run(dir);
  assert.equal(code, 1, out);
  assert.match(out, new RegExp(`jscpd\\.clones: measured=${baseline.jscpd.clones + 1} baseline=${baseline.jscpd.clones}`));
});

test('missing reports fail instead of counting as zero', () => {
  const dir = fixtureDir();
  const { code, out } = run(dir);
  assert.equal(code, 1, out);
  assert.match(out, /report missing/);
});

test('a jscpd report with no duplicates key fails instead of counting zero clones', () => {
  const dir = fixtureDir();
  writeQualityReports(dir);
  const reports = join(dir, 'quality-reports', 'jscpd', 'jscpd-report.json');
  const jscpd = JSON.parse(readFileSync(reports, 'utf8'));
  delete jscpd.duplicates;
  writeFileSync(reports, JSON.stringify(jscpd));
  const { code, out } = run(dir);
  assert.equal(code, 1, out);
  assert.match(out, /jscpd\.clones: not measured/);
});

test('Spectral info and hint findings count against their zero baselines', () => {
  const dir = fixtureDir();
  writeQualityReports(dir, { spectral: [{ severity: 2 }, { severity: 3 }] });
  const { code, out } = run(dir);
  assert.equal(code, 1, out);
  assert.match(out, /spectral\.infos: measured=1 baseline=0/);
  assert.match(out, /spectral\.hints: measured=1 baseline=0/);
});

function writeSonarReports(dir, { total = 0, coverage = String(baseline.sonar.minimumCoverage), ncloc = '123456' } = {}) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'measures.json'), JSON.stringify({ component: { measures: [
    { metric: 'bugs', value: '0' }, { metric: 'vulnerabilities', value: '0' },
    { metric: 'code_smells', value: '0' }, { metric: 'security_hotspots', value: '0' },
    { metric: 'duplicated_lines_density', value: '1.0' }, { metric: 'coverage', value: coverage },
    { metric: 'ncloc', value: ncloc },
  ] } }));
  writeFileSync(join(dir, 'issues.json'), JSON.stringify({ total, issues: [] }));
}

test('Sonar at baseline with coverage at the explicit minimum passes', () => {
  const dir = fixtureDir();
  const sonar = join(dir, 'sonar-reports');
  writeSonarReports(sonar);
  const { code, out } = run(dir, ['--sonar', sonar]);
  assert.equal(code, 0, out);
  assert.match(out, new RegExp(`sonar\\.coverage: ${baseline.sonar.minimumCoverage} >= minimum ${baseline.sonar.minimumCoverage}`));
});

test('Sonar coverage above 0 but below the explicit minimum fails', () => {
  const dir = fixtureDir();
  const sonar = join(dir, 'sonar-reports');
  writeSonarReports(sonar, { coverage: String(baseline.sonar.minimumCoverage - 0.1) });
  const { code, out } = run(dir, ['--sonar', sonar]);
  assert.equal(code, 1, out);
  assert.match(out, new RegExp(`sonar\\.coverage: measured=${baseline.sonar.minimumCoverage - 0.1} minimum=${baseline.sonar.minimumCoverage}`));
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

test('Sonar with no lines analysed fails', () => {
  const dir = fixtureDir();
  const sonar = join(dir, 'sonar-reports');
  writeSonarReports(sonar, { ncloc: '0' });
  const { code, out } = run(dir, ['--sonar', sonar]);
  assert.equal(code, 1, out);
  assert.match(out, /sonar\.ncloc/);
});

const vuln = (name, score) => ({ name, cvssv3: { baseScore: score } });

// A report shaped like a real scan: NVD data source loaded, zero analysis
// exceptions, at least minimumDependencies enumerated across both apps,
// exceljs present in the API tree.
function owaspReport(dir, dependencies, scanInfoOverrides = {}) {
  const file = join(dir, 'dependency-check-report.json');
  const filler = [];
  for (let i = dependencies.length; i < baseline.owasp.minimumDependencies; i += 1) {
    const app = i % 2 === 0 ? 'api' : 'web';
    filler.push({
      fileName: `filler-${i}:1.0.0`,
      filePath: `/repo/pmis/apps/${app}/node_modules/filler-${i}/package.json`,
      packages: [{ id: `pkg:npm/filler-${i}@1.0.0` }],
      vulnerabilities: [],
    });
  }
  const scanInfo = {
    engineVersion: '13.1.0',
    dataSource: [{ name: 'NVD API Last Checked', timestamp: '2026-12-16T00:00:00Z' }],
    // analysisExceptions omitted, as the real serializer omits it when empty
    ...scanInfoOverrides,
  };
  writeFileSync(file, JSON.stringify({ scanInfo, dependencies: [...dependencies, ...filler] }));
  return file;
}
const exceljsDep = (vulnerabilities) => ({
  fileName: 'exceljs:4.4.0',
  filePath: '/repo/pmis/apps/api/node_modules/exceljs/package.json',
  packages: [{ id: 'pkg:npm/exceljs@4.4.0' }],
  vulnerabilities,
});

// The real baseline allowance is 0 since exceljs left the tree when #4025
// merged (2026-12-17), and the gate arms its exceljs-presence check only
// while the allowance is non-zero. Pin the fixture allowance explicitly so
// both the armed presence check and the zero-allowance behaviour stay
// tested without touching the real shrink-only baseline.
function withExceljsAllowance(dir, allowance) {
  const baselineFile = join(dir, 'ratchet-baseline.json');
  const edited = JSON.parse(readFileSync(baselineFile, 'utf8'));
  edited.owasp.knownExceljsVulnerabilitiesAtOrAboveThreshold = allowance;
  writeFileSync(baselineFile, JSON.stringify(edited));
}

test('OWASP real scan shape with known exceljs findings at allowance passes', () => {
  const dir = fixtureDir();
  const file = owaspReport(dir, [
    exceljsDep(Array.from({ length: baseline.owasp.knownExceljsVulnerabilitiesAtOrAboveThreshold }, (_, i) => vuln(`CVE-2026-1000${i}`, 7.5))),
    { fileName: 'lodash:4.0.0', filePath: '/repo/pmis/apps/web/node_modules/lodash/package.json',
      packages: [{ id: 'pkg:npm/lodash@4.0.0' }], vulnerabilities: [vuln('CVE-TEST-LOW', 5.0)] },
  ]);
  const { code, out } = run(dir, ['--owasp', file]);
  assert.equal(code, 0, out);
  assert.match(out, /owasp\.dependencies: \d+ enumerated/);
  assert.match(out, /owasp\.analysisExceptions: 0/);
  assert.match(out, /owasp\.suppressedVulnerabilities: 0 <= baseline 0/);
});

test('OWASP empty scan (dependencies=1, the previous false success) fails', () => {
  const dir = fixtureDir();
  // Non-zero allowance arms the exceljs-presence check asserted below.
  withExceljsAllowance(dir, 10);
  const file = join(dir, 'dependency-check-report.json');
  writeFileSync(file, JSON.stringify({
    scanInfo: { engineVersion: '13.1.0', dataSource: [], analysisExceptions: [] },
    dependencies: [{ fileName: 'semver:6.3.1', filePath: '/repo/pmis/apps/web/package-lock.json?semver', vulnerabilities: [vuln('GHSA-TEST', 6.2)] }],
  }));
  const { code, out } = run(dir, ['--owasp', file]);
  assert.equal(code, 1, out);
  assert.match(out, /owasp\.dependencies: measured=1 minimum=/);
  assert.match(out, /owasp\.dataSource: no NVD data source/);
  assert.match(out, /no dependency from apps\/api/);
  assert.match(out, /owasp\.exceljs: exceljs is not among/);
});

test('OWASP analysis exception (NVD 429) fails even with a full dependency list', () => {
  const dir = fixtureDir();
  const file = owaspReport(dir, [exceljsDep([])], {
    analysisExceptions: [{ exception: {
      message: 'org.owasp.dependencycheck.data.update.exception.UpdateException: Error updating the NVD Data',
      cause: { message: 'NvdApiException: NVD Returned Status Code: 429' },
    } }],
  });
  const { code, out } = run(dir, ['--owasp', file]);
  assert.equal(code, 1, out);
  assert.match(out, /owasp\.analysisException: .*Error updating the NVD Data \(cause: .*429\)/);
});

test('OWASP new high-severity package fails', () => {
  const dir = fixtureDir();
  const file = owaspReport(dir, [
    exceljsDep([]),
    { fileName: 'evil:1.0.0', filePath: '/repo/pmis/apps/web/node_modules/evil/package.json',
      packages: [{ id: 'pkg:npm/evil@1.0.0' }], vulnerabilities: [vuln('CVE-TEST-9999', 9.8)] },
  ]);
  const { code, out } = run(dir, ['--owasp', file]);
  assert.equal(code, 1, out);
  assert.match(out, /evil:1\.0\.0 CVE-TEST-9999 CVSS 9\.8/);
});

test('OWASP severity-only high finding without a CVSS score fails', () => {
  const dir = fixtureDir();
  const file = owaspReport(dir, [
    exceljsDep([]),
    { fileName: 'evil:1.0.0', filePath: '/repo/pmis/apps/web/node_modules/evil/package.json',
      packages: [{ id: 'pkg:npm/evil@1.0.0' }], vulnerabilities: [{ name: 'GHSA-TEST-HIGH', severity: 'HIGH' }] },
  ]);
  const { code, out } = run(dir, ['--owasp', file]);
  assert.equal(code, 1, out);
  assert.match(out, /GHSA-TEST-HIGH/);
});

test('OWASP exceljs findings above the known allowance fail, duplicates by CVE count once', () => {
  const dir = fixtureDir();
  const duplicated = Array.from({ length: baseline.owasp.knownExceljsVulnerabilitiesAtOrAboveThreshold }, (_, i) => vuln(`CVE-2026-2000${i}`, 8.0));
  const file = owaspReport(dir, [
    // The same allowance CVEs reported twice (NVD + Node Audit) plus one new CVE.
    exceljsDep([...duplicated, ...duplicated, vuln('CVE-2026-29999', 8.0)]),
  ]);
  const { code, out } = run(dir, ['--owasp', file]);
  assert.equal(code, 1, out);
  assert.match(out, new RegExp(`owasp\\.exceljsKnownVulnerabilities: measured=${baseline.owasp.knownExceljsVulnerabilitiesAtOrAboveThreshold + 1} baseline=${baseline.owasp.knownExceljsVulnerabilitiesAtOrAboveThreshold}`));
});

test('OWASP suppressed findings above the explicit limit fail instead of passing with a note', () => {
  const dir = fixtureDir();
  const file = owaspReport(dir, [
    exceljsDep([]),
    { fileName: 'evil:1.0.0', filePath: '/repo/pmis/apps/web/node_modules/evil/package.json',
      packages: [{ id: 'pkg:npm/evil@1.0.0' }], vulnerabilities: [],
      suppressedVulnerabilities: [vuln('CVE-TEST-SUPPRESSED', 9.8)] },
  ]);
  const { code, out } = run(dir, ['--owasp', file]);
  assert.equal(code, 1, out);
  assert.match(out, /owasp\.suppressedVulnerabilities: measured=1 baseline=0/);
});

test('OWASP lookalike package cannot spend the exceljs allowance', () => {
  const dir = fixtureDir();
  const file = owaspReport(dir, [
    exceljsDep([]),
    { fileName: 'exceljs-helper:1.0.0', filePath: '/repo/pmis/apps/api/node_modules/exceljs-helper/package.json',
      packages: [{ id: 'pkg:npm/exceljs-helper@1.0.0' }], vulnerabilities: [vuln('CVE-TEST-LOOKALIKE', 9.8)] },
    { fileName: '@evil/exceljs:1.0.0', filePath: '/repo/pmis/apps/web/node_modules/@evil/exceljs/package.json',
      packages: [{ id: 'pkg:npm/%40evil/exceljs@1.0.0' }], vulnerabilities: [vuln('CVE-TEST-SCOPED', 9.8)] },
  ]);
  const { code, out } = run(dir, ['--owasp', file]);
  assert.equal(code, 1, out);
  assert.match(out, /exceljs-helper:1\.0\.0 CVE-TEST-LOOKALIKE CVSS 9\.8/);
  assert.match(out, /@evil\/exceljs:1\.0\.0 CVE-TEST-SCOPED CVSS 9\.8/);
  assert.match(out, /owasp\.exceljsKnownVulnerabilities: 0 <= baseline/);
});

test('OWASP lookalike package does not fake exceljs presence', () => {
  const dir = fixtureDir();
  // Non-zero allowance arms the exceljs-presence check asserted below.
  withExceljsAllowance(dir, 10);
  const file = owaspReport(dir, [
    { fileName: 'exceljs-helper:1.0.0', filePath: '/repo/pmis/apps/api/node_modules/exceljs-helper/package.json',
      packages: [{ id: 'pkg:npm/exceljs-helper@1.0.0' }], vulnerabilities: [] },
  ]);
  const { code, out } = run(dir, ['--owasp', file]);
  assert.equal(code, 1, out);
  assert.match(out, /owasp\.exceljs: exceljs is not among/);
});

test('OWASP zero exceljs allowance: full scan without exceljs passes, its return with a high finding fails', () => {
  const dir = fixtureDir();
  withExceljsAllowance(dir, 0);
  // exceljs is gone from the tree, so a real full scan no longer lists it;
  // the enumeration, data-source and both-apps checks still apply.
  const clean = run(dir, ['--owasp', owaspReport(dir, [])]);
  assert.equal(clean.code, 0, clean.out);
  assert.match(clean.out, /owasp\.exceljsKnownVulnerabilities: 0 <= baseline 0/);
  // If exceljs ever returns with a CVSS >= 7 finding, the zero allowance
  // fails it like any other package.
  const returned = run(dir, ['--owasp', owaspReport(dir, [exceljsDep([vuln('CVE-TEST-RETURN', 9.8)])])]);
  assert.equal(returned.code, 1, returned.out);
  assert.match(returned.out, /owasp\.exceljsKnownVulnerabilities: measured=1 baseline=0/);
});

test('a gate count whose baseline limit was deleted fails instead of passing', () => {
  const dir = fixtureDir();
  const baselineFile = join(dir, 'ratchet-baseline.json');
  const edited = JSON.parse(readFileSync(baselineFile, 'utf8'));
  delete edited.owasp.maximumSuppressedVulnerabilities;
  delete edited.spectral.infos;
  writeFileSync(baselineFile, JSON.stringify(edited));
  const file = owaspReport(dir, [exceljsDep([])]);
  const { code, out } = run(dir, ['--owasp', file]);
  assert.equal(code, 1, out);
  assert.match(out, /owasp\.suppressedVulnerabilities: no baseline limit/);
  writeQualityReports(dir);
  const quality = run(dir);
  assert.equal(quality.code, 1, quality.out);
  assert.match(quality.out, /spectral\.infos: no baseline limit/);
});
