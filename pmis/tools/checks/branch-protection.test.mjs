// Tests for branch-protection.mjs (architectural audit item 6, 2026-12-21).
// Run: node --test pmis/tools/checks/branch-protection.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DESIRED, protectionGaps } from './branch-protection.mjs';

test('desired protection: strict, admins enforced, reviews, quality + db-security + CodeQL blocking', () => {
  assert.equal(DESIRED.strict, true);
  assert.equal(DESIRED.enforce_admins, true);
  assert.ok(DESIRED.required_approving_review_count >= 1);
  for (const c of ['Merge gate (exact-head, ancestors, migrations, hot files)',
    'Analyze (javascript-typescript)', 'API (typecheck, lint, build, tests on PostgreSQL 16)'])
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
    required_pull_request_reviews: { required_approving_review_count: 1, dismiss_stale_reviews: true },
    enforce_admins: { enabled: true },
    allow_force_pushes: { enabled: false },
    allow_deletions: { enabled: false },
    required_conversation_resolution: { enabled: true },
  };
  assert.deepEqual(protectionGaps(live), []);
});
