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
// checks are measured green on real carriers (a required check that never
// runs, or runs red on main, would freeze every merge): the merge-gate
// workflow always runs on every carrier (no path filter), so requiring it
// can never strand a carrier, and it carries the quality/db-security checks
// (migration reservations, db grants, hot-file drift, ancestor chain).
//
//   node pmis/tools/checks/branch-protection.mjs --check   # read-only gap report
//   node pmis/tools/checks/branch-protection.mjs --apply   # admin token required
// --apply needs a token with administration rights in GITHUB_TOKEN/GH_TOKEN
// and is run by the merge owner after measurement, never from a carrier CI.
import { pathToFileURL } from 'node:url';

export const MERGE_GATE_CHECK = 'Merge gate (exact-head, ancestors, migrations, hot files)';

export const DESIRED = {
  strict: true, // carrier must be up to date with main before merging
  enforce_admins: true,
  required_approving_review_count: 1,
  dismiss_stale_reviews: true,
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
  const reviews = live?.required_pull_request_reviews || {};
  if ((reviews.required_approving_review_count || 0) < DESIRED.required_approving_review_count)
    gaps.push(`required approving reviews is ${reviews.required_approving_review_count || 0}, desired ${DESIRED.required_approving_review_count}`);
  if (reviews.dismiss_stale_reviews !== true) gaps.push('stale reviews are not dismissed on a new push');
  if (live?.enforce_admins?.enabled !== true) gaps.push('enforce_admins is off: admins can bypass every gate');
  if (live?.allow_force_pushes?.enabled) gaps.push('force pushes to main are allowed');
  if (live?.allow_deletions?.enabled) gaps.push('deleting main is allowed');
  if (live?.required_conversation_resolution?.enabled !== true) gaps.push('conversation resolution is not required');
  return gaps;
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
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 403 || res.status === 429) {
    console.error(`GitHub rate limit / forbidden (HTTP ${res.status}) - stopping, no retry`);
    process.exit(2);
  }
  if (!res.ok) throw new Error(`GitHub ${method} ${path}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.status === 204 ? null : res.json();
}

async function main() {
  const mode = process.argv[2] || '--check';
  const live = await gh('GET', '/branches/main/protection');
  const gaps = protectionGaps(live);
  if (mode === '--check') {
    if (!gaps.length) console.log('main protection meets the desired gate');
    else { console.log(`main protection gaps (${gaps.length}):`); gaps.forEach((g) => console.log(`- ${g}`)); }
    process.exit(gaps.length ? 1 : 0);
  }
  if (mode !== '--apply') { console.error('usage: branch-protection.mjs --check|--apply'); process.exit(2); }
  // Preserve any other live settings; only the gate fields move to DESIRED.
  await gh('PUT', '/branches/main/protection', {
    required_status_checks: { strict: DESIRED.strict, contexts: DESIRED.required_checks },
    enforce_admins: DESIRED.enforce_admins,
    required_pull_request_reviews: {
      required_approving_review_count: DESIRED.required_approving_review_count,
      dismiss_stale_reviews: DESIRED.dismiss_stale_reviews,
      require_code_owner_reviews: false,
      require_last_push_approval: false,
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
