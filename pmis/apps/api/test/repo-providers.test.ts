import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  githubReleaseCall, parseReleaseResult, parseRepoEvent, pullAllPages,
  releaseIdempotencyKey, repoActivationVerdict, repoCommentCall,
  repoDeletePlan, repoFingerprint, repoNextPage, repoProbeCall,
  verifyRepoWebhook,
} from '../src/integrations/repo-providers';

/** Packages 11/32/52: GitHub, release publishing, GitLab/Bitbucket (mock HTTP). */
describe('repo providers', () => {
  it('verifies GitHub/Bitbucket HMAC and GitLab token webhooks', () => {
    const raw = '{"zen":"hi"}';
    const sig = 'sha256=' + createHmac('sha256', 'secret').update(raw).digest('hex');
    expect(verifyRepoWebhook('github', 'secret', raw, { 'x-hub-signature-256': sig })).toBe(true);
    expect(verifyRepoWebhook('github', 'secret', raw + 'x', { 'x-hub-signature-256': sig })).toBe(false);
    expect(verifyRepoWebhook('bitbucket', 'secret', raw, { 'x-hub-signature': sig })).toBe(true);
    expect(verifyRepoWebhook('gitlab', 'secret', raw, { 'x-gitlab-token': 'secret' })).toBe(true);
    expect(verifyRepoWebhook('gitlab', 'secret', raw, { 'x-gitlab-token': 'nope' })).toBe(false);
    expect(verifyRepoWebhook('github', '', raw, { 'x-hub-signature-256': sig })).toBe(false);
  });
  it('normalises events onto local entities with dedupe keys', () => {
    expect(parseRepoEvent('github', 'ping', { hook_id: 7, repository: { full_name: 'o/r' } }).kind).toBe('ping');
    const pr = parseRepoEvent('github', 'pull_request',
      { pull_request: { number: 5, title: 'Fix' }, repository: { full_name: 'o/r' } });
    expect(pr).toMatchObject({ kind: 'pull_request', localEntity: 'task', externalId: '5' });
    const mr = parseRepoEvent('gitlab', 'Merge Request Hook',
      { project: { path_with_namespace: 'g/p' }, object_attributes: { iid: 3, title: 'MR' } });
    expect(mr).toMatchObject({ kind: 'pull_request', repoFullName: 'g/p' });
    const bb = parseRepoEvent('bitbucket', 'pullrequest:created',
      { repository: { full_name: 'w/r' }, pullrequest: { id: 9, title: 'PR' } });
    expect(bb).toMatchObject({ kind: 'pull_request', externalId: '9' });
    const rel = parseRepoEvent('github', 'release',
      { release: { tag_name: 'v1.0', name: 'One' }, repository: { full_name: 'o/r' } });
    expect(rel).toMatchObject({ kind: 'release', localEntity: 'release' });
  });
  it('pulls every page without a 100 cap (mock HTTP)', async () => {
    const pages: Record<string, { headers: Record<string, string>; body: unknown; items: number[] }> = {
      'https://api.github.com/x?page=1': {
        headers: { link: '<https://api.github.com/x?page=2>; rel="next"' },
        body: [], items: Array.from({ length: 100 }, (_, i) => i),
      },
      'https://api.github.com/x?page=2': {
        headers: {}, body: [], items: [100, 101],
      },
    };
    const all = await pullAllPages('github', 'https://api.github.com/x?page=1',
      async (url) => pages[url]!);
    expect(all).toHaveLength(102);
    expect(repoNextPage('bitbucket', {}, { next: 'https://api.bitbucket.org/2.0/x?page=2' }))
      .toContain('page=2');
    expect(repoNextPage('github', {}, [])).toBe(null);
  });
  it('builds write-back and probe calls on fixed official hosts', () => {
    expect(new URL(repoCommentCall('github', 'o/r', '5', 'tok', 'done').url).host).toBe('api.github.com');
    expect(new URL(repoCommentCall('gitlab', 'g/p', '3', 'tok', 'done').url).host).toBe('gitlab.com');
    expect(new URL(repoCommentCall('bitbucket', 'w/r', '9', 'tok', 'done').url).host).toBe('api.bitbucket.org');
    expect(repoProbeCall('github', 'tok').url).toContain('/user');
  });
  it('publishes releases natively with idempotency and classifies answers', () => {
    const key = releaseIdempotencyKey('o/r', 'v1.0');
    const call = githubReleaseCall('tok', {
      repoFullName: 'o/r', tag: 'v1.0', name: 'One', notes: 'notes',
      prerelease: false, idempotencyKey: key,
    });
    expect(call.url).toContain('/repos/o/r/releases');
    expect(call.headers['idempotency-key']).toBe(key);
    expect(parseReleaseResult(201, { id: 44 })).toMatchObject({ ok: true, releaseId: '44' });
    expect(parseReleaseResult(422, { errors: [{ code: 'already_exists' }] }).ok).toBe(true);
    expect(parseReleaseResult(503, {}).retryable).toBe(true);
  });
  it('locks activation until ping/test passes for the exact fingerprint', () => {
    const fp = repoFingerprint({ provider: 'gitlab', repoFullName: 'G/P', secretSealed: true });
    expect(repoActivationVerdict({ enabled: true, fingerprint: fp, testedFingerprint: null, testOk: false }).allowed).toBe(false);
    expect(repoActivationVerdict({ enabled: true, fingerprint: fp, testedFingerprint: fp, testOk: true }).allowed).toBe(true);
    expect(repoDeletePlan('bitbucket')).toHaveLength(4);
  });
});
