// Self-test for the realApi contract gate (SKILLS-FIX-20261218-31): a planted
// stale entry and a planted duplicate must both fail, parameter names must
// normalise, and a clean partial allowlist must pass.
// Run: node --test sham/tools/quality/check-realapi-contract.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRealApi, normalisePath } from './check-realapi-contract.mjs';

const CONTRACT = [
  'openapi: 3.0.3',
  'paths:',
  '  /settings/client-errors:',
  '    get:',
  '      operationId: getClientErrors',
  '  /messages/actions/{message_id}/forward:',
  '    post:',
  '      operationId: forwardMessage',
  '  /bi/odata/{set}:',
  '    get:',
  '      operationId: getOdataSet',
  'components:',
  '  schemas: {}',
  '',
].join('\n');

test('clean partial allowlist passes, parameter names normalise', () => {
  const realApi = [
    "  ['get', '/settings/client-errors'],",
    "  ['post', '/messages/actions/:id/forward'],",
  ].join('\n');
  const r = checkRealApi(realApi, CONTRACT);
  assert.equal(r.entries, 2);
  assert.equal(r.operations, 3);
  assert.deepEqual(r.problems, []);
});

test('planted stale entry fails', () => {
  const realApi = "  ['get', '/client-errors/settings/client-errors'],";
  const r = checkRealApi(realApi, CONTRACT);
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /not in contract/);
});

test('planted duplicate under another parameter name fails', () => {
  const realApi = [
    "  ['get', '/bi/odata/:set'],",
    "  ['get', '/bi/odata/:x'],",
  ].join('\n');
  const r = checkRealApi(realApi, CONTRACT);
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /duplicate/);
});

test('unparseable entry shape fails instead of escaping', () => {
  const realApi = '  [\'get\', "/settings/client-errors"],';
  const r = checkRealApi(realApi, CONTRACT);
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /could not be parsed/);
});

test('normalisePath unifies :param and {param} and trims trailing slash', () => {
  assert.equal(normalisePath('/a/:id/b/'), '/a/{}/b');
  assert.equal(normalisePath('/a/{id}/b'), '/a/{}/b');
  assert.equal(normalisePath('/'), '/');
});
