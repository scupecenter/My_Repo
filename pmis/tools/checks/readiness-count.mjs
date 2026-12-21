#!/usr/bin/env node
// TEST2-20261218-38/42/46 (A02/A06/A10): honest readiness counting for open carriers.
//
// The raw statusCheckRollup lies in three measured ways: a single neutral
// Graphify context makes a carrier read SUCCESS (278 carriers), stacked
// carriers had no real CI at all while reading green, and empty /
// keep / preservation / orphan carriers inflate the open count. This tool
// defines the words once:
//   greenReal   = every required check (by exact name, the nine contexts in
//                 main branch protection since RLS coverage was required on
//                 2026-12-18) concluded success or skipped on the carrier's
//                 final head. Skipped counts because GitHub counts a skipped
//                 required check as passed (the changed-areas scoping job
//                 decides API/Web that way). Graphify and
//                 dependabot-config never count.
//   noRealCi    = none of the required checks is present on the head.
//   cancelled   = a required check was cancelled by concurrency and none
//                 failed: a measurement gap, not a failure (A06). Measure
//                 the final head only; a cancelled run on a superseded
//                 head says nothing about the carrier.
//   preservation= empty diff, or a keep/preservation/orphan title: counted
//                 apart from topical carriers and excluded from every
//                 green/failed/pending count, never closed by this tool.
//                 total = preservation + topical, and greenReal +
//                 failedReal + cancelledOnly + pendingReal + noRealCi
//                 = topical.
// Input: a JSON file (argv[2]) of
//   [{number,title,base,changedFiles,checks:[{name,conclusion}]}]
// Output: one JSON object of exact counts. Read-only; no network.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const REQUIRED_CHECKS = [
  'OpenAPI contract lint',
  'Installer scripts (syntax and shellcheck)',
  'API (typecheck, lint, build, tests on PostgreSQL 16)',
  'SAST (semgrep)',
  'Dependencies (grype)',
  'Web (typecheck, lint, unit tests, build, Playwright e2e)',
  'IaC (checkov, report only)',
  'Secrets (gitleaks)',
  'RLS coverage',
];

const PRESERVATION_TITLE = /\b(keep|preservation|orphan)\b/i;

export function classify(carriers) {
  const out = {
    total: carriers.length,
    stacked: 0,
    preservation: 0,
    topical: 0,
    greenReal: 0,
    greenApparentOnly: 0,
    noRealCi: 0,
    cancelledOnly: 0,
    failedReal: 0,
    pendingReal: 0,
  };
  for (const c of carriers) {
    if (c.base && c.base !== 'main') out.stacked += 1;
    const preservation = c.changedFiles === 0 || PRESERVATION_TITLE.test(c.title ?? '');
    if (preservation) {
      out.preservation += 1;
      continue;
    }
    out.topical += 1;
    const byName = new Map((c.checks ?? []).map((x) => [x.name, x.conclusion]));
    const required = REQUIRED_CHECKS.map((n) => byName.get(n));
    const present = required.filter((x) => x !== undefined);
    if (present.length === 0) {
      out.noRealCi += 1;
      // A rollup SUCCESS here can only be Graphify/dependabot-config.
      if ((c.checks ?? []).length > 0) out.greenApparentOnly += 1;
    } else if (required.every((x) => x === 'success' || x === 'skipped')) {
      out.greenReal += 1;
    } else if (present.some((x) => x === 'failure')) {
      out.failedReal += 1;
    } else if (present.some((x) => x === 'cancelled')) {
      out.cancelledOnly += 1;
    } else {
      out.pendingReal += 1;
    }
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const carriers = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  console.log(JSON.stringify(classify(carriers), null, 2));
}
