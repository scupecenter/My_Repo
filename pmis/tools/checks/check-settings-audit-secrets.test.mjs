import assert from 'node:assert/strict';
import test from 'node:test';
import { staticProblems } from './check-settings-audit-secrets.mjs';

test('static mode proves health door, sensitive review and mirror (SET-05)', () => {
  assert.deepEqual(staticProblems(), []);
});
test('a rewritten audit row or missing health door fails (SET-05)', () => {
  const body = 'UPDATE public.audit_log SET before = NULL; settings_audit_mask(before';
  const problems = staticProblems(() => body);
  assert.ok(problems.some((p) => p.includes('rewrites audit_log')));
  assert.ok(problems.some((p) => p.includes('settings_credential_rotation_health')));
});
