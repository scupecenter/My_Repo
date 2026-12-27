import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  applyRepoFieldMapping, githubReleaseCall, parseReleaseResult, parseRepoEvent,
  pullAllPages, releaseIdempotencyKey, repoActivationVerdict, repoCommentCall,
  repoDeletePlan, repoFingerprint, repoNextPage, repoProbeCall, repoRetryable,
  repoRetryDelayMs, repoSyncDecision, validateRepoFieldMapping,
  verifyRepoWebhook, REPO_CATALOG, repoCatalogEntry,
} from '../src/integrations/repo-providers';
import { connectorTemplate } from '../src/integrations/framework/connector-templates';
import { templateById } from '../src/integrations/framework/activation';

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
    expect(bb).toMatchObject({ kind: 'pull_request', externalId: '9', url: 'https://bitbucket.org/w/r/pull-requests/9' });
    expect(parseRepoEvent('bitbucket', 'repo:ping', { repository: { full_name: 'w/r' } }).kind).toBe('ping');
    const mrClosed = parseRepoEvent('gitlab', 'Merge Request Hook',
      { project: { path_with_namespace: 'g/sub/p' }, object_attributes: { iid: 3, title: 'MR', state: 'merged' } });
    expect(mrClosed).toMatchObject({ state: 'merged', url: 'https://gitlab.com/g/sub/p/-/merge_requests/3' });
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
    // a next-page URL off the official host is refused (token never leaves it)
    expect(repoNextPage('github', { link: '<https://evil.example/x?page=2>; rel="next"' }, [])).toBe(null);
    expect(repoNextPage('bitbucket', {}, { next: 'https://evil.example/2.0/x' })).toBe(null);
    // exceeding the page bound fails loudly, never silently truncates
    await expect(pullAllPages('github', 'https://api.github.com/x?page=1',
      async () => ({ headers: { link: '<https://api.github.com/x?page=2>; rel="next"' }, body: [], items: [1] }), 2))
      .rejects.toThrow('pagination exceeded');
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
    const base = { provider: 'gitlab' as const, repoFullName: 'G/P', secretEnc: 'enc-a', tokenEnc: 'tok-a',
      fieldMapping: { summary: 'title' }, conflictPolicy: 'manual' as const, syncDirection: 'two_way' };
    const fp = repoFingerprint(base);
    // rotating either sealed secret changes the exact fingerprint
    expect(repoFingerprint({ ...base, repoFullName: 'g/p', secretEnc: 'enc-b' })).not.toBe(fp);
    expect(repoFingerprint({ ...base, repoFullName: 'g/p', tokenEnc: null })).not.toBe(fp);
    // mapping, conflict policy and sync direction are in the fingerprint too
    expect(repoFingerprint({ ...base, fieldMapping: {} })).not.toBe(fp);
    expect(repoFingerprint({ ...base, fieldMapping: { summary: 'state' } })).not.toBe(fp);
    expect(repoFingerprint({ ...base, conflictPolicy: 'external_wins' })).not.toBe(fp);
    expect(repoFingerprint({ ...base, syncDirection: 'inbound' })).not.toBe(fp);
    expect(repoFingerprint({ ...base, repoFullName: 'g/p' })).toBe(fp);
    expect(repoActivationVerdict({ enabled: true, fingerprint: fp, testedFingerprint: null, testOk: false }).allowed).toBe(false);
    expect(repoActivationVerdict({ enabled: true, fingerprint: fp, testedFingerprint: fp, testOk: true }).allowed).toBe(true);
    expect(repoDeletePlan('bitbucket')).toHaveLength(4);
  });
  it('is in the central catalogs with sealed secret fields and OFF defaults', () => {
    for (const key of ['github', 'gitlab', 'bitbucket']) {
      const tpl = connectorTemplate(key);
      expect(tpl, key).not.toBeNull();
      expect(tpl!.secret_fields).toEqual(['webhook_secret', 'api_token']);
      expect(tpl!.required_config).toContain('full_name');
      expect(tpl!.config_defaults.conflict_policy).toBe('manual');
      expect(templateById(key), key).not.toBeNull();
      expect(templateById(key)!.secretFields).toEqual(['webhook_secret', 'api_token']);
    }
    expect(connectorTemplate('github')!.scopes.map((s) => s.name)).toContain('repo:release');
    expect(templateById('gitlab')!.authHeader).toBe('private-token');
  });
  it('validates and applies a custom field mapping over the defaults', () => {
    expect(validateRepoFieldMapping({ summary: 'title' }).ok).toBe(true);
    expect(validateRepoFieldMapping({ summary: 'nope' }).ok).toBe(false);
    expect(validateRepoFieldMapping({ 'bad path!': 'title' }).ok).toBe(false);
    const mapped = applyRepoFieldMapping(
      { summary: 'Fix pump', iid: 7, state: 'opened', nested: { label: 'x' } },
      { summary: 'title' });
    expect(mapped).toMatchObject({ title: 'Fix pump', external_id: '7', state: 'opened' });
  });
  it('decides sync conflicts by policy and recency', () => {
    const base = { localTitle: 'Old', localState: 'open', localUpdatedAt: '2026-12-27T00:00:00Z' };
    const older = { title: 'New', state: 'closed', updated_at: '2026-12-26T00:00:00Z' };
    expect(repoSyncDecision({ policy: 'manual', ...base, mapped: older }).action).toBe('conflict');
    expect(repoSyncDecision({ policy: 'external_wins', ...base, mapped: older }).action).toBe('apply');
    expect(repoSyncDecision({ policy: 'local_wins', ...base, mapped: older }).action).toBe('skip');
    expect(repoSyncDecision({ policy: 'manual', ...base,
      mapped: { ...older, updated_at: '2026-12-28T00:00:00Z' } }).action).toBe('apply');
    expect(repoSyncDecision({ policy: 'manual', ...base,
      mapped: { title: 'Old', state: 'open' } }).action).toBe('apply');
  });
  it('retries only 429/5xx with bounded backoff honouring Retry-After', () => {
    expect(repoRetryable(429)).toBe(true);
    expect(repoRetryable(503)).toBe(true);
    expect(repoRetryable(422)).toBe(false);
    expect(repoRetryDelayMs(0, 2)).toBe(2000);
    expect(repoRetryDelayMs(10, null)).toBeLessThanOrEqual(30_000);
  });
});

describe('repo central catalogue adoption (packages 11/32/52)', () => {
  it('every entry is tab 9, bilingual, OFF, sealed-secret, pinned host', () => {
    expect(REPO_CATALOG.map((e) => e.packageNo)).toEqual([11, 32, 52, 52]);
    for (const e of REPO_CATALOG) {
      expect(e.tab).toBe(9);
      expect(e.tabKey).toBe('development_release');
      expect(e.defaultEnabled).toBe(false);
      expect(e.labelAr.length).toBeGreaterThan(0);
      expect(e.secretFields).toContain('api_token');
      expect(e.hosts.every((h) => !h.includes('://'))).toBe(true);
      expect(e.fieldMap.some((f) => 'fk_entity' in f)).toBe(true);
    }
    expect(repoCatalogEntry('github')?.catalogId).toBe('github-inbound');
    expect(repoCatalogEntry('nope')).toBe(null);
  });
  it('templates carry the same catalogue identity', () => {
    for (const [key, pkg] of [['github', 11], ['release', 32], ['gitlab', 52], ['bitbucket', 52]] as const) {
      const t = connectorTemplate(key);
      expect(t?.tab).toBe(9);
      expect(t?.package_no).toBe(pkg);
      expect(t?.default_enabled).toBe(false);
      expect(t?.display_name_ar?.length).toBeGreaterThan(0);
    }
  });
});
