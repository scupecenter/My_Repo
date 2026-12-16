import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { censusRows, parseBaseline } from './identity-census.mjs';

const here = dirname(fileURLToPath(import.meta.url));

test('parseBaseline reads email + classification and skips comments', () => {
  const map = parseBaseline('# note\nowner@example.com owner\n\nagent@example.com known-agent\n');
  assert.equal(map.get('owner@example.com'), 'owner');
  assert.equal(map.get('agent@example.com'), 'known-agent');
  assert.equal(map.size, 2);
});

test('censusRows groups author and committer, marks unrecorded as new-unverified', () => {
  const baseline = parseBaseline('owner@example.com owner\n');
  const rows = censusRows([
    {
      authorEmail: 'Owner@Example.com', authorName: 'Owner', authorDate: '2026-01-02T00:00:00Z',
      committerEmail: 'owner@example.com', committerName: 'Owner', committerDate: '2026-01-02T00:00:00Z',
    },
    {
      authorEmail: 'new@example.com', authorName: 'New', authorDate: '2026-01-03T00:00:00Z',
      committerEmail: 'owner@example.com', committerName: 'Owner', committerDate: '2026-01-03T00:00:00Z',
    },
  ], baseline);
  assert.equal(rows.length, 2);
  const owner = rows.find((r) => r.email === 'owner@example.com');
  assert.equal(owner.author, 1);
  assert.equal(owner.committer, 2);
  assert.equal(owner.classification, 'owner');
  const fresh = rows.find((r) => r.email === 'new@example.com');
  assert.equal(fresh.classification, 'new-unverified');
});

test('check script passes on recorded identities and fails on a new one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'identity-census-'));
  try {
    const checks = join(dir, 'pmis', 'tools', 'checks');
    mkdirSync(checks, { recursive: true });
    copyFileSync(join(here, 'check-commit-identities.sh'), join(checks, 'check-commit-identities.sh'));
    writeFileSync(join(checks, 'identity-baseline.txt'), 'owner@example.com owner\n');
    const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf-8' });
    git('init', '-q');
    git('config', 'user.name', 'Owner');
    git('config', 'user.email', 'owner@example.com');
    writeFileSync(join(dir, 'a.txt'), 'a\n');
    git('add', '.');
    git('commit', '-qm', 'one');
    const script = join(checks, 'check-commit-identities.sh');
    execFileSync('sh', [script, '--repo', dir], { encoding: 'utf-8' });
    git('config', 'user.email', 'stranger@example.com');
    writeFileSync(join(dir, 'b.txt'), 'b\n');
    git('add', '.');
    git('commit', '-qm', 'two');
    let failure = null;
    try {
      execFileSync('sh', [script, '--repo', dir], { encoding: 'utf-8' });
    } catch (err) {
      failure = err;
    }
    assert.ok(failure, 'check must fail on a new unverified identity');
    assert.match(String(failure.stdout), /new unverified identity: stranger@example\.com/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
