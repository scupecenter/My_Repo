// Tests for branch-protection.mjs (architectural audit item 6, 2026-12-21).
// Run: node --test sham/tools/checks/branch-protection.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DESIRED, QUALITY_CHECK, ACTIONS_APP_ID, protectionGaps, measureProtection } from './branch-protection.mjs';

test('desired protection: strict, admins enforced, reviews, quality + db-security + CodeQL blocking', () => {
  assert.equal(DESIRED.strict, true);
  assert.equal(DESIRED.enforce_admins, true);
  assert.ok(DESIRED.required_approving_review_count >= 1);
  for (const c of ['Merge gate (exact-head, ancestors, migrations, hot files)', QUALITY_CHECK,
    'Analyze (javascript-typescript)', 'Analyze (actions)', 'Analyze (python)',
    'RLS coverage', 'API (typecheck, lint, build, tests on PostgreSQL 16)'])
    assert.ok(DESIRED.required_checks.includes(c), c);
  assert.ok(!DESIRED.required_checks.some((c) => /report only/i.test(c)), 'a report-only check is not a gate');
});

test('protectionGaps names every weakening of the live protection', () => {
  const live = {
    required_status_checks: { strict: false, contexts: ['API (typecheck, lint, build, tests on PostgreSQL 16)', 'IaC (checkov, report only)'] },
    required_pull_request_reviews: { required_approving_review_count: 0, dismiss_stale_reviews: true },
    enforce_admins: { enabled: false },
    allow_force_pushes: { enabled: false },
    allow_deletions: { enabled: false },
    required_conversation_resolution: { enabled: true },
  };
  const gaps = protectionGaps(live);
  assert.ok(gaps.some((g) => /strict/.test(g)));
  assert.ok(gaps.some((g) => /enforce_admins/.test(g)));
  assert.ok(gaps.some((g) => /review/.test(g)));
  assert.ok(gaps.some((g) => /Merge gate/.test(g)));
  assert.ok(gaps.some((g) => /report only/.test(g)));
});

test('protectionGaps is empty when live protection meets the desired gate', () => {
  const live = {
    required_status_checks: { strict: true, contexts: DESIRED.required_checks },
    required_pull_request_reviews: { required_approving_review_count: 1, dismiss_stale_reviews: true, require_last_push_approval: true },
    enforce_admins: { enabled: true },
    allow_force_pushes: { enabled: false },
    allow_deletions: { enabled: false },
    required_conversation_resolution: { enabled: true },
  };
  assert.deepEqual(protectionGaps(live), []);
});

test('protectionGaps: a desired check bound to another app, or no last-push approval, is a weakening', () => {
  const live = {
    required_status_checks: {
      strict: true,
      contexts: DESIRED.required_checks,
      checks: DESIRED.required_checks.map((context) => ({ context, app_id: context === QUALITY_CHECK ? -1 : ACTIONS_APP_ID })),
    },
    required_pull_request_reviews: { required_approving_review_count: 1, dismiss_stale_reviews: true, require_last_push_approval: false },
    enforce_admins: { enabled: true },
    allow_force_pushes: { enabled: false },
    allow_deletions: { enabled: false },
    required_conversation_resolution: { enabled: true },
  };
  const gaps = protectionGaps(live);
  assert.ok(gaps.some((g) => /not bound to the GitHub Actions app/.test(g) && g.includes(QUALITY_CHECK)));
  assert.ok(gaps.some((g) => /last push/.test(g)));
});

test('measureProtection: qualified only when every desired check is green on main and the workflow is on main', () => {
  const green = DESIRED.required_checks.map((name) => ({ name, status: 'completed', conclusion: 'success' }));
  assert.equal(measureProtection({ checkRuns: green, mergeGateWorkflowOnMain: true }).qualified, true);
  // Workflow not merged to main yet: requiring its check would strand every carrier.
  const noWorkflow = measureProtection({ checkRuns: green, mergeGateWorkflowOnMain: false });
  assert.equal(noWorkflow.qualified, false);
  assert.ok(noWorkflow.blockers.some((b) => /not on main/.test(b)));
  // Red, cancelled, pending and missing on main each block qualification.
  for (const bad of [
    { status: 'completed', conclusion: 'failure' },
    { status: 'completed', conclusion: 'cancelled' },
    { status: 'in_progress', conclusion: null },
  ]) {
    const runs = green.map((r) => (r.name === QUALITY_CHECK ? { name: r.name, ...bad } : r));
    const m = measureProtection({ checkRuns: runs, mergeGateWorkflowOnMain: true });
    assert.equal(m.qualified, false, JSON.stringify(bad));
    assert.ok(m.blockers.some((b) => b.includes(QUALITY_CHECK)));
  }
  const missing = measureProtection({ checkRuns: green.slice(1), mergeGateWorkflowOnMain: true });
  assert.equal(missing.qualified, false);
  assert.ok(missing.blockers.some((b) => /missing on main/.test(b)));
});
