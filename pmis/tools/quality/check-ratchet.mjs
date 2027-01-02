// Shrink-only ratchet gate for Knip, jscpd, Spectral, SonarQube and OWASP
// Dependency-Check. Advisory measurement ended 2026-12-16: the baseline in
// ratchet-baseline.json was measured on main, and any count above its
// baseline now fails the job. When a fix lowers a count, lower the baseline
// in the same pull request; never raise a baseline to make a run pass.
//
// The gate is fail-closed about measurement itself, not only about counts:
// a missing or unparseable report, a Knip issue type with no baseline entry
// (an uncounted type must never pass silently), an OWASP scan that
// enumerated too few dependencies, reported no NVD data source, or carries
// analysis exceptions, suppressed OWASP findings above their explicit
// limit, a jscpd report with no duplicates array, Spectral info/hint
// findings above their zero baselines, and a SonarQube run whose measured
// coverage is below the explicit minimum in the baseline all fail instead
// of counting as zero or clean.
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

function check(label, measured, limit, details = []) {
  if (limit === undefined || limit === null || Number.isNaN(limit)) {
    problems.push(`${label}: no baseline limit in ratchet-baseline.json (a count with no limit must not pass silently)`);
  } else if (measured === undefined || measured === null || Number.isNaN(measured)) {
    problems.push(`${label}: not measured (missing or unparseable report value)`);
  } else if (measured > limit) {
    const named = details.length ? ` [${details.join('; ')}]` : '';
    problems.push(`${label}: measured=${measured} baseline=${limit} (new findings; fix them or, if a fix lowered another count, lower that baseline — never raise this one)${named}`);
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

// Exact exceljs identity only: the npm package named exactly "exceljs".
// A substring test would also match lookalikes such as "exceljs-helper",
// "@scope/exceljs" or a path that merely contains the word, letting a
// different package spend the exceljs allowance (or fake its presence).
function isExceljsDependency(dep) {
  const packageIds = (Array.isArray(dep?.packages) ? dep.packages : []).map((pkg) => pkg?.id ?? '');
  if (packageIds.some((id) => /^pkg:npm\/exceljs@/i.test(id))) return true;
  if (/^exceljs[:@]/i.test(dep?.fileName ?? '')) return true;
  const segments = (dep?.filePath ?? '').toLowerCase().split(/[\\/]/);
  return segments.some((segment, i) => segment === 'node_modules' && segments[i + 1] === 'exceljs');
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
  check('sonar.securityHotspots', measures.security_hotspots, baseline.sonar.securityHotspots);
  check('sonar.duplicatedLinesDensity', measures.duplicated_lines_density, baseline.sonar.duplicatedLinesDensity);
  // The analysis must have measured real code, not an empty project.
  if (!(measures.ncloc > 0)) {
    problems.push(`sonar.ncloc: measured=${measures.ncloc ?? 'missing'} (no lines of code analysed; the scan did not measure the tree)`);
  } else {
    notes.push(`sonar.ncloc: ${measures.ncloc} lines analysed`);
  }
  // Coverage must clear an explicit floor, not merely be above 0: the old
  // structural 0.0 came from an unwired lcov path, and any token value
  // above 0 would have passed while the real suites were not reaching
  // SonarQube. minimumCoverage in ratchet-baseline.json is the floor
  // (70, set 2026-12-16 against the 72.9 measured from the real API + web
  // lcov on this carrier; raise it as coverage improves, never lower it).
  const minimumCoverage = baseline.sonar.minimumCoverage;
  if (!(measures.coverage >= minimumCoverage)) {
    problems.push(`sonar.coverage: measured=${measures.coverage ?? 'missing'} minimum=${minimumCoverage} (coverage below the explicit floor; lcov from the real test suites is not reaching SonarQube, or coverage regressed)`);
  } else {
    notes.push(`sonar.coverage: ${measures.coverage} >= minimum ${minimumCoverage} (measured from lcov)`);
  }
} else if (mode === '--owasp') {
  const report = readJson(process.argv[3] ?? 'owasp-reports/dependency-check-report.json', 'OWASP Dependency-Check');
  const threshold = baseline.owasp.failCvssAtOrAbove;
  const dependencies = Array.isArray(report?.dependencies) ? report.dependencies : null;
  if (report && !dependencies) {
    problems.push('owasp.dependencies: not an array in the report (the scan did not enumerate dependencies)');
  }
  // A scan whose NVD update or analysis failed still writes a report; it
  // must never pass. The empty success this closes: dependencies=1, an
  // NVD 429 analysis exception, and exceljs 0 of its 10 CVSS >= 7 CVEs because the lockfiles
  // were scanned without node_modules and without NVD data.
  // The report serializer omits analysisExceptions entirely when it is
  // empty (verified on the first real scan, run 49790965819), so absent
  // means zero; a present-but-not-array value is still a failure. The
  // empty-scan shape is caught by the data-source, enumeration and
  // exceljs-presence checks below, and the tool's own exit code is no
  // longer swallowed in the workflow.
  const exceptions = report?.scanInfo?.analysisExceptions ?? [];
  if (!Array.isArray(exceptions)) {
    problems.push('owasp.analysisExceptions: present in scanInfo but not an array (cannot prove the analysis completed cleanly)');
  } else if (exceptions.length > 0) {
    for (const entry of exceptions) {
      const message = entry?.exception?.message ?? JSON.stringify(entry);
      const cause = entry?.exception?.cause?.message;
      problems.push(`owasp.analysisException: ${message}${cause ? ` (cause: ${cause})` : ''}`);
    }
  } else {
    notes.push('owasp.analysisExceptions: 0');
  }
  const dataSources = Array.isArray(report?.scanInfo?.dataSource) ? report.scanInfo.dataSource : [];
  const nvdSources = dataSources.filter((source) => /nvd/i.test(source?.name ?? ''));
  if (nvdSources.length === 0) {
    problems.push(`owasp.dataSource: no NVD data source in scanInfo (found: ${dataSources.map((s) => s?.name).join(', ') || 'none'}; vulnerability data was not loaded)`);
  } else {
    notes.push(`owasp.dataSource: ${nvdSources.map((s) => `${s.name} @ ${s.timestamp ?? 'no timestamp'}`).join('; ')}`);
  }
  if (dependencies) {
    const minimum = baseline.owasp.minimumDependencies;
    if (dependencies.length < minimum) {
      problems.push(`owasp.dependencies: measured=${dependencies.length} minimum=${minimum} (the scan enumerated too few dependencies to be the real API + web trees; scanning lockfiles without node_modules produces a near-empty report)`);
    } else {
      notes.push(`owasp.dependencies: ${dependencies.length} enumerated (minimum ${minimum})`);
    }
    // Both apps must be represented, so one tree dropping out of the scan
    // cannot hide behind the other tree's count.
    for (const app of ['apps/api', 'apps/web']) {
      const represented = dependencies.some((dep) => (dep.filePath ?? '').includes(app));
      if (!represented) {
        problems.push(`owasp.dependencies: no dependency from ${app} in the report (that tree was not scanned)`);
      }
    }
    // While the exceljs allowance is non-zero, exceljs itself must be in
    // the enumerated set; its absence means the API tree was not really
    // scanned (the allowance drops to 0 in the pull request that removes
    // exceljs, which also disables this check).
    if (baseline.owasp.knownExceljsVulnerabilitiesAtOrAboveThreshold > 0) {
      const exceljsPresent = dependencies.some((dep) => isExceljsDependency(dep));
      if (!exceljsPresent) {
        problems.push('owasp.exceljs: exceljs is not among the enumerated dependencies (the API dependency tree was not really scanned)');
      }
    }
  }
  // Deduplicate by CVE per package: the same CVE can arrive from both the
  // NVD CPE match and the Node Audit (GitHub Advisory) analyzer, and must
  // count once against the exceljs allowance.
  const seen = new Set();
  let exceljsHits = 0;
  let suppressed = 0;
  for (const dep of dependencies ?? []) {
    if ('suppressedVulnerabilities' in dep && !Array.isArray(dep.suppressedVulnerabilities)) {
      problems.push(`owasp.suppressedVulnerabilities: present but not an array for ${dep.fileName ?? dep.filePath ?? 'unknown dependency'} (cannot prove how many findings were suppressed)`);
    }
    suppressed += Array.isArray(dep.suppressedVulnerabilities) ? dep.suppressedVulnerabilities.length : 0;
    const identity = dep.packages?.[0]?.id ?? dep.fileName ?? dep.filePath ?? 'unknown';
    for (const vuln of dep.vulnerabilities ?? []) {
      const cve = `${vuln.name ?? ''} ${JSON.stringify(vuln.references ?? [])}`.match(/CVE-\d{4}-\d+/i)?.[0]?.toUpperCase();
      const key = `${identity}|${cve ?? vuln.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const score = vuln.cvssv3?.baseScore ?? vuln.cvssv4?.baseScore ?? vuln.cvssv2?.score
        ?? (/^(high|critical)$/i.test(vuln.severity ?? '') ? threshold : 0);
      if (score < threshold) continue;
      if (isExceljsDependency(dep)) {
        exceljsHits += 1;
      } else {
        problems.push(`owasp: ${dep.fileName ?? dep.filePath} ${vuln.name} CVSS ${score} >= ${threshold} (new high-severity dependency vulnerability)`);
      }
    }
  }
  // Suppressed findings are gated, not merely noted: a suppression hides a
  // finding from the vulnerabilities list, so any count above the explicit
  // limit in the baseline (0; the real scan on this carrier suppressed
  // none) fails instead of passing with a note.
  check('owasp.suppressedVulnerabilities', dependencies ? suppressed : undefined, baseline.owasp.maximumSuppressedVulnerabilities);
  check('owasp.exceljsKnownVulnerabilities', dependencies ? exceljsHits : undefined, baseline.owasp.knownExceljsVulnerabilitiesAtOrAboveThreshold);
} else {
  const reports = join(here, 'quality-reports');
  const knip = readJson(join(reports, 'knip.json'), 'Knip');
  const knipIssues = Array.isArray(knip?.issues) ? knip.issues : null;
  if (knip && !knipIssues) {
    problems.push('knip.issues: not an array in the report (Knip did not produce an issue list)');
  }
  // Count every issue type Knip reports, not only the types that happened
  // to be non-zero when the baseline was first recorded: a type present in
  // the report with no baseline entry fails here instead of passing
  // uncounted, and a baselined type absent from a non-empty report fails
  // as unmeasured instead of counting as zero.
  const reportedKeys = new Set();
  for (const issue of knipIssues ?? []) {
    for (const [key, value] of Object.entries(issue)) {
      if (Array.isArray(value)) reportedKeys.add(key);
    }
  }
  for (const key of reportedKeys) {
    if (!(key in baseline.knip)) {
      problems.push(`knip.${key}: issue type present in the report but missing from ratchet-baseline.json (uncounted types must not pass silently; measure it on main and add its baseline)`);
    }
  }
  const knipCount = (key) => (knipIssues ?? []).reduce((n, issue) => n + (Array.isArray(issue[key]) ? issue[key].length : 0), 0);
  // Name every finding of an over-baseline type (file:name) in the failure
  // itself, so the check run annotation identifies what to fix without
  // downloading the report artifact; counts and exit behaviour unchanged.
  const knipDetails = (key) => (knipIssues ?? []).flatMap((issue) =>
    (Array.isArray(issue[key]) ? issue[key] : []).map((item) =>
      `${issue.file ?? 'unknown file'}:${item?.name ?? JSON.stringify(item)}`));
  for (const key of Object.keys(baseline.knip)) {
    if (key === 'suppressed') {
      check('knip.suppressed', Array.isArray(knip?.suppressed) ? knip.suppressed.length : undefined, baseline.knip.suppressed,
        Array.isArray(knip?.suppressed) ? knip.suppressed.map((item) => item?.file ?? JSON.stringify(item)) : []);
    } else if (knipIssues && knipIssues.length > 0 && !reportedKeys.has(key)) {
      check(`knip.${key}`, undefined, baseline.knip[key]);
    } else {
      check(`knip.${key}`, knipIssues ? knipCount(key) : undefined, baseline.knip[key], knipDetails(key));
    }
  }

  const jscpd = readJson(join(reports, 'jscpd', 'jscpd-report.json'), 'jscpd');
  // A missing or non-array duplicates key is unmeasured, not zero clones.
  check('jscpd.clones', Array.isArray(jscpd?.duplicates) ? jscpd.duplicates.length : undefined, baseline.jscpd.clones);
  check('jscpd.duplicatedLines', jscpd?.statistics?.total?.duplicatedLines, baseline.jscpd.duplicatedLines);
  check('jscpd.duplicatedPercentage', jscpd?.statistics?.total?.percentage, baseline.jscpd.duplicatedPercentage);

  const spectral = readJson(join(reports, 'spectral.json'), 'Spectral');
  // Every Spectral severity is baselined (0 error, 1 warning, 2 info,
  // 3 hint); info/hint findings count against their zero baselines instead
  // of passing uncounted, and an unknown severity fails as uncounted.
  const sev = { 0: 'errors', 1: 'warnings', 2: 'infos', 3: 'hints' };
  if (Array.isArray(spectral)) {
    for (const item of spectral) {
      if (!(item?.severity in sev)) {
        problems.push(`spectral.severity: unknown severity ${JSON.stringify(item?.severity)} in the report (uncounted severities must not pass silently)`);
      }
    }
  }
  for (const key of Object.values(sev)) {
    check(`spectral.${key}`, Array.isArray(spectral) ? spectral.filter((i) => sev[i.severity] === key).length : undefined, baseline.spectral[key]);
  }
}

for (const note of notes) console.log(note);
if (problems.length) {
  console.error(`Ratchet gate FAILED (${problems.length}):`);
  for (const problem of problems) {
    console.error(`- ${problem}`);
    // Surface each measured-vs-baseline problem as a workflow annotation so
    // the exact count is visible on the check run itself, not only in logs.
    // The gate's own tests set RATCHET_ANNOTATIONS=0 for their fixture runs:
    // fixture failures are expected there and must not pollute the real
    // check run's annotations (exit code and problem list are unaffected).
    if (process.env.RATCHET_ANNOTATIONS !== '0') {
      console.error(`::error::Ratchet gate: ${problem}`);
    }
  }
  process.exit(1);
}
console.log('Ratchet gate passed: no count above its shrink-only baseline.');
