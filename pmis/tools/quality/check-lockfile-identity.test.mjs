// Tests for the lockfile root-identity gate: a matching tree passes,
// the historical forms mismatch (lockfile root "forms" beside
// package.json "sham-cw-forms") fails, and version drift, a missing
// sibling package.json, and a missing root entry each fail closed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkLockfileIdentity, identityProblems } from './check-lockfile-identity.mjs';

function writePackage(root, dir, pkg, lock) {
  mkdirSync(join(root, dir), { recursive: true });
  if (pkg !== null) writeFileSync(join(root, dir, 'package.json'), JSON.stringify(pkg));
  if (lock !== null) writeFileSync(join(root, dir, 'package-lock.json'), JSON.stringify(lock));
}

function lockFor(name, version) {
  return {
    name,
    version,
    lockfileVersion: 3,
    requires: true,
    packages: { '': { name, version } },
  };
}

test('matching name and version passes', () => {
  const root = mkdtempSync(join(tmpdir(), 'lock-identity-'));
  writePackage(root, 'a', { name: 'alpha', version: '1.0.0' }, lockFor('alpha', '1.0.0'));
  writePackage(root, 'nested/b', { name: '@scope/beta', version: '0.1.0' }, lockFor('@scope/beta', '0.1.0'));
  const { lockfiles, problems } = checkLockfileIdentity(root);
  assert.equal(lockfiles.length, 2);
  assert.deepEqual(problems, []);
});

test('stale root name beside a renamed package fails (the forms case)', () => {
  const problems = identityProblems(
    'pmis/design/forms/package-lock.json',
    { name: 'sham-cw-forms', version: '1.0.0' },
    lockFor('forms', '1.0.0'),
  );
  assert.equal(problems.length, 2);
  assert.match(problems[0], /lockfile name "forms" does not match package\.json name "sham-cw-forms"/);
  assert.match(problems[1], /root package name "forms" does not match/);
});

test('version drift at the top level and root entry fails', () => {
  const problems = identityProblems(
    'a/package-lock.json',
    { name: 'alpha', version: '2.0.0' },
    lockFor('alpha', '1.0.0'),
  );
  assert.equal(problems.length, 2);
  assert.match(problems[0], /lockfile version "1\.0\.0" does not match package\.json version "2\.0\.0"/);
  assert.match(problems[1], /root package version "1\.0\.0" does not match/);
});

test('missing sibling package.json fails closed', () => {
  const root = mkdtempSync(join(tmpdir(), 'lock-identity-'));
  writePackage(root, 'orphan', null, lockFor('orphan', '1.0.0'));
  const { problems } = checkLockfileIdentity(root);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /no sibling package\.json/);
});

test('missing root entry fails closed', () => {
  const problems = identityProblems(
    'a/package-lock.json',
    { name: 'alpha', version: '1.0.0' },
    { name: 'alpha', version: '1.0.0', lockfileVersion: 3, packages: {} },
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0], /no root \(""\) entry/);
});

test('node_modules lockfiles are ignored', () => {
  const root = mkdtempSync(join(tmpdir(), 'lock-identity-'));
  writePackage(root, 'node_modules/dep', { name: 'dep', version: '1.0.0' }, lockFor('other', '9.9.9'));
  const { lockfiles, problems } = checkLockfileIdentity(root);
  assert.deepEqual(lockfiles, []);
  assert.deepEqual(problems, []);
});
