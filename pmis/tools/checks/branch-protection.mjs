#!/usr/bin/env node
// Branch protection for main (architectural audit item 6, 2026-12-21).
//
// Measured live on 2026-12-21, the gates were weaker than they looked:
// strict=false (a carrier could merge without being up to date with main),
// enforce_admins=false, required approving reviews=0, and the required list
// included "IaC (checkov, report only)" - a report-only job counted as a
// gate - while the quality gate, the database-security checks and CodeQL
// were not required at all.
//
// DESIRED below is the full gate. It is applied only after the candidate
// checks are measured green on the exact head of main (a required check that
// never runs, or runs red on main, would freeze every merge): --apply
// measures first and refuses, without writing anything, until every desired
// check is green on main and the merge-gate workflow itself is on main.
// Every desired check always reports on every carrier: CI, security and
// CodeQL have no path filter, the quality workflow's path filter was removed
// for exactly this reason (a path-filtered required check strands carriers
// that do not touch its paths), and the merge-gate workflow has neither a
// path nor a base filter and carries the db-security checks (migration
// reservations and collisions, db grants, hot-file drift, ancestor chain)
// beside the RLS-coverage job. Sequence: merge the gate carrier, let main's
// exact head run every desired check green, then --apply and read back.
//
//   node pmis/tools/checks/branch-protection.mjs --check    # read-only gap report
//   node pmis/tools/checks/branch-protection.mjs --measure  # read-only qualification
//   node pmis/tools/checks/branch-protection.mjs --apply    # measure, then apply
// --apply needs a token with administration rights in GITHUB_TOKEN/GH_TOKEN
// and is run by the merge owner after measurement, never from a carrier CI.
import { pathToFileURL } from 'node:url';

export const MERGE_GATE_CHECK = 'Merge gate (exact-head, ancestors, migrations, hot files)';
export const QUALITY_CHECK = 'Knip + jscpd + Spectral (shrink-only ratchet gate)';
/** Required checks are bound to the GitHub Actions app, so no other app or
 *  status poster can satisfy a gate by reusing its name. */
export const ACTIONS_APP_ID = 15368;

export const DESIRED = {
  strict: true, // carrier must be up to date with main before merging
  enforce_admins: true,
  required_approving_review_count: 1,
  dismiss_stale_reviews: true,
  // The one code owner is the carrier author, so code-owner review would
  // strand every carrier (nobody can approve their own pull request);
  // one approving review, dismissed when stale, with the last push also
  // approved, is the strongest review gate this repository can run.
  require_code_owner_reviews: false,
  require_last_push_approval: true,
  require_conversation_resolution: true,
  allow_force_pushes: false,
  allow_deletions: false,
  required_checks: [
    'OpenAPI contract lint',
    'Installer scripts (syntax and shellcheck)',
    'API (typecheck, lint, build, tests on PostgreSQL 16)',
    'Web (typecheck, lint, unit tests, build, Playwright e2e)',
    'SAST (semgrep)',
    'Dependencies (grype)',
    'Secrets (gitleaks)',
    'RLS coverage',
    MERGE_GATE_CHECK,
    QUALITY_CHECK,
    'Analyze (actions)',
    'Analyze (javascript-typescript)',
    'Analyze (python)',
  ],
};

/** Every way the live protection is weaker than DESIRED, in plain words. */
export function protectionGaps(live) {
  const gaps = [];
  const rsc = live?.required_status_checks || {};
  const contexts = rsc.contexts || [];
  if (rsc.strict !== true) gaps.push('strict is off: a carrier can merge without being up to date with main');
  for (const c of DESIRED.required_checks)
    if (!contexts.includes(c)) gaps.push(`required check missing: ${c}`);
  for (const c of contexts)
    if (/report only/i.test(c)) gaps.push(`report-only check counted as a gate: ${c}`);
  for (const c of rsc.checks || [])
    if (DESIRED.required_checks.includes(c.context) && c.app_id !== ACTIONS_APP_ID)
      gaps.push(`required check not bound to the GitHub Actions app: ${c.context}`);
  const reviews = live?.required_pull_request_reviews || {};
  if ((reviews.required_approving_review_count || 0) < DESIRED.required_approving_review_count)
    gaps.push(`required approving reviews is ${reviews.required_approving_review_count || 0}, desired ${DESIRED.required_approving_review_count}`);
  if (reviews.dismiss_stale_reviews !== true) gaps.push('stale reviews are not dismissed on a new push');
  if (reviews.require_last_push_approval !== true) gaps.push('the last push does not need approval');
  if (live?.enforce_admins?.enabled !== true) gaps.push('enforce_admins is off: admins can bypass every gate');
  if (live?.allow_force_pushes?.enabled) gaps.push('force pushes to main are allowed');
  if (live?.allow_deletions?.enabled) gaps.push('deleting main is allowed');
  if (live?.required_conversation_resolution?.enabled !== true) gaps.push('conversation resolution is not required');
  return gaps;
}

/**
 * Qualified measurement: every desired check green (completed + success) on
 * the exact head of main, and the merge-gate workflow present on main.
 * Anything missing, pending, cancelled or red is not qualified, and --apply
 * refuses: requiring a check that has not proven green on main would freeze
 * every merge behind a gate that may never report.
 */
export function measureProtection({ checkRuns = [], mergeGateWorkflowOnMain = false } = {}) {
  const rows = DESIRED.required_checks.map((name) => {
    const run = checkRuns.filter((c) => c.name === name).at(-1);
    const state = !run ? 'missing'
      : run.status !== 'completed' ? run.status
      : run.conclusion === 'success' ? 'green' : run.conclusion;
    return { name, state };
  });
  const blockers = rows.filter((r) => r.state !== 'green').map((r) => `${r.name}: ${r.state} on main`);
  if (!mergeGateWorkflowOnMain) blockers.push('merge-gate workflow is not on main yet');
  return { qualified: blockers.length === 0, rows, blockers };
}

const REPO = process.env.GITHUB_REPOSITORY || 'scupecenter/My_Repo';
async function gh(method, path, body) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const res = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    signal: AbortSignal.timeout(30_000),
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 403 || res.status === 429) {
    console.error(`GitHub rate limit / forbidden (HTTP ${res.status}) - stopping, no retry`);
    process.exit(2);
  }
  if (!res.ok) throw new Error(`GitHub ${method} ${path}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.status === 204 ? null : res.json();
}

async function measureLive() {
  const branch = await gh('GET', '/branches/main');
  const runs = await gh(`/commits/${branch.commit.sha}/check-runs?per_page=100`);
  let workflowOnMain = true;
  try { await gh('/contents/.github/workflows/merge-gates.yml?ref=main'); }
  catch { workflowOnMain = false; }
  const measured = measureProtection({ checkRuns: runs.check_runs || [], mergeGateWorkflowOnMain: workflowOnMain });
  console.log(`main exact head ${branch.commit.sha.slice(0, 12)}:`);
  for (const r of measured.rows) console.log(`- ${r.state}: ${r.name}`);
  if (!workflowOnMain) console.log('- missing: merge-gate workflow on main');
  console.log(measured.qualified
    ? 'qualified: every desired check is green on the exact head of main'
    : `not qualified (${measured.blockers.length}): ${measured.blockers.join('; ')}`);
  return measured;
}

async function main() {
  const mode = process.argv[2] || '--check';
  if (mode === '--measure') { process.exit((await measureLive()).qualified ? 0 : 1); }
  const live = await gh('GET', '/branches/main/protection');
  const gaps = protectionGaps(live);
  if (mode === '--check') {
    if (!gaps.length) console.log('main protection meets the desired gate');
    else { console.log(`main protection gaps (${gaps.length}):`); gaps.forEach((g) => console.log(`- ${g}`)); }
    process.exit(gaps.length ? 1 : 0);
  }
  if (mode !== '--apply') { console.error('usage: branch-protection.mjs --check|--measure|--apply'); process.exit(2); }
  if (!(await measureLive()).qualified) {
    console.error('refusing to apply: the desired gate is not measured green on main yet; nothing was written');
    process.exit(1);
  }
  // Preserve any other live settings; only the gate fields move to DESIRED.
  await gh('PUT', '/branches/main/protection', {
    required_status_checks: {
      strict: DESIRED.strict,
      checks: DESIRED.required_checks.map((context) => ({ context, app_id: ACTIONS_APP_ID })),
    },
    enforce_admins: DESIRED.enforce_admins,
    required_pull_request_reviews: {
      required_approving_review_count: DESIRED.required_approving_review_count,
      dismiss_stale_reviews: DESIRED.dismiss_stale_reviews,
      require_code_owner_reviews: DESIRED.require_code_owner_reviews,
      require_last_push_approval: DESIRED.require_last_push_approval,
    },
    restrictions: null,
    allow_force_pushes: DESIRED.allow_force_pushes,
    allow_deletions: DESIRED.allow_deletions,
    required_conversation_resolution: DESIRED.require_conversation_resolution,
  });
  const after = protectionGaps(await gh('GET', '/branches/main/protection'));
  console.log(after.length ? `applied, remaining gaps:\n- ${after.join('\n- ')}` : 'applied and read back: main protection meets the desired gate');
  process.exit(after.length ? 1 : 0);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
