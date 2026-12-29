import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  normaliseRepoLinks,
  repoLinkAttention,
  repoLinksSummary,
  safeRepoLinkUrl,
} from './repo-links.js';

/** Packages 11/32/52 mobile surface: GitHub/GitLab/Bitbucket links on the phone. */
test('normalises server link rows and drops malformed ones', () => {
  const links = normaliseRepoLinks([
    {
      id: 'a', provider: 'github', repo_full_name: 'o/r', external_kind: 'pull_request',
      pr_number: 5, pr_title: 'Fix', pr_url: 'https://github.com/o/r/pull/5',
      state: 'open', ci_status: 'failure', sync_status: 'applied',
      last_seen_at: '2026-12-27T10:00:00Z',
    },
    {
      id: 'b', provider: 'gitlab', repo_full_name: 'g/p', external_kind: 'issue',
      pr_number: 3, pr_title: 'Bug', pr_url: 'https://gitlab.com/g/p/-/issues/3',
      state: 'closed', ci_status: 'unknown', sync_status: 'conflict',
      last_seen_at: '2026-12-27T09:00:00Z',
    },
    { id: 'c', provider: 'evil', pr_number: 1 },
    { provider: 'github', pr_number: 'x' },
    null,
  ]);
  assert.equal(links.length, 2);
  assert.equal(links[0]?.provider, 'github');
  assert.equal(links[1]?.externalKind, 'issue');
});

test('only official provider hosts are openable from the phone', () => {
  assert.equal(safeRepoLinkUrl('github', 'https://github.com/o/r/pull/5'), 'https://github.com/o/r/pull/5');
  assert.equal(safeRepoLinkUrl('gitlab', 'https://gitlab.com/g/p/-/merge_requests/3'), 'https://gitlab.com/g/p/-/merge_requests/3');
  assert.equal(safeRepoLinkUrl('bitbucket', 'https://bitbucket.org/w/r/pull-requests/9'), 'https://bitbucket.org/w/r/pull-requests/9');
  assert.equal(safeRepoLinkUrl('github', 'https://github.com.evil.example/o/r'), null);
  assert.equal(safeRepoLinkUrl('github', 'https://gitlab.com/g/p'), null);
  assert.equal(safeRepoLinkUrl('github', 'javascript:alert(1)'), null);
  assert.equal(safeRepoLinkUrl('github', 'http://github.com/o/r'), null);
});

test('attention and summary count CI failures and sync conflicts', () => {
  const links = normaliseRepoLinks([
    { id: 'a', provider: 'github', repo_full_name: 'o/r', external_kind: 'pull_request', pr_number: 5, pr_title: '', pr_url: 'https://github.com/o/r/pull/5', state: 'open', ci_status: 'failure', sync_status: 'applied', last_seen_at: '2026-12-27T10:00:00Z' },
    { id: 'b', provider: 'bitbucket', repo_full_name: 'w/r', external_kind: 'pull_request', pr_number: 9, pr_title: '', pr_url: 'https://bitbucket.org/w/r/pull-requests/9', state: 'merged', ci_status: 'success', sync_status: 'conflict', last_seen_at: '2026-12-27T11:00:00Z' },
    { id: 'c', provider: 'github', repo_full_name: 'o/r', external_kind: 'issue', pr_number: 7, pr_title: '', pr_url: 'https://github.com/o/r/issues/7', state: 'open', ci_status: 'pending', sync_status: 'applied', last_seen_at: '2026-12-27T08:00:00Z' },
  ]);
  assert.deepEqual(repoLinkAttention(links).map((l) => l.id), ['b', 'a']);
  const s = repoLinksSummary(links);
  assert.equal(s.total, 3);
  assert.equal(s.open, 2);
  assert.equal(s.ciFailure, 1);
  assert.equal(s.conflicts, 1);
  assert.equal(s.byProvider.github, 2);
  assert.equal(s.byProvider.bitbucket, 1);
  assert.equal(s.byProvider.gitlab, 0);
});
