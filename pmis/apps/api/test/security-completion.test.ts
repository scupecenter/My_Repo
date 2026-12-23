import { describe, expect, it } from 'vitest';
import { classifyProposal, mayAutoExecute } from '../src/ai/ai-hitl-policy';
import { isSensitiveKey, redact, redactString } from '../src/common/redact';
import {
  BUILD_LIMITS_DEFAULT, SlidingWindowLimiter, buildDoorOf, limitFor,
} from '../src/security-completion/build-guard';
import {
  checkServerUrl, classifyBuildToken, evaluatePatProbes, normaliseBuildRepository,
  normaliseServerOrigin, parseServerUrlAllowlist,
} from '../src/security-completion/build-dispatch-policy';
import {
  bounceDedupKey, normaliseBounceEvents, signBounce, verifyBounceSignature,
} from '../src/security-completion/mail-bounce';
import { SECRET_DEFS, secretDef } from '../src/security-completion/secret-registry';

/** Security completion (99985): pure policy tests — no database, no server. */
describe('AI HITL: no silent sensitive execution', () => {
  it('status moves always need a human, even relaxed with QC pass', () => {
    const v = classifyProposal('status_moves', { kind: 'record_transition', register_key: 'sites', action: 'submit' });
    expect(v.sensitive).toBe(true);
    expect(mayAutoExecute({ scopeApprovalRequired: false, qcDecision: 'pass', verdict: v })).toBe(false);
  });
  it('money/identity/credential fields and sensitive registers need a human', () => {
    for (const p of [
      { kind: 'record_create', register_key: 'sites', body: { amount: 5 } },
      { kind: 'record_create', register_key: 'invoices', body: { title: 'x' } },
      { kind: 'record_create', register_key: 'sites', body: { api_key: 'x' } },
      { kind: 'task_document', title: 't', text: 'hello' },
      { kind: 'comment_task', text: 'the password is hunter2' },
    ]) {
      const v = classifyProposal('draft_records', p);
      expect(v.approvalRequired).toBe(true);
      expect(mayAutoExecute({ scopeApprovalRequired: false, qcDecision: 'pass', verdict: v })).toBe(false);
    }
  });
  it('routine proposals still auto-execute only when relaxed and QC passes', () => {
    const v = classifyProposal('comments', { kind: 'comment_task', text: 'looks good' });
    expect(v.sensitive).toBe(false);
    expect(mayAutoExecute({ scopeApprovalRequired: false, qcDecision: 'pass', verdict: v })).toBe(true);
    expect(mayAutoExecute({ scopeApprovalRequired: true, qcDecision: 'pass', verdict: v })).toBe(false);
    expect(mayAutoExecute({ scopeApprovalRequired: false, qcDecision: 'blocked', verdict: v })).toBe(false);
  });
  it('reasons never echo field values', () => {
    const v = classifyProposal('draft_records', { kind: 'record_create', body: { salary: 99999 } });
    expect(JSON.stringify(v)).not.toContain('99999');
  });
});

describe('redact: logs and exports', () => {
  it('masks keys that merely contain a secret word', () => {
    expect(isSensitiveKey('smtp_password')).toBe(true);
    expect(isSensitiveKey('bounce_secret')).toBe(true);
    expect(isSensitiveKey('title')).toBe(false);
    expect(redact({ smtp_password: 'x', nested: { signing_key: 'y', ok: 1 } }))
      .toEqual({ smtp_password: '[redacted]', nested: { signing_key: '[redacted]', ok: 1 } });
  });
  it('masks bearer tokens, JWTs, PEM blocks and URL credentials in text', () => {
    const line = 'auth Bearer abcdefgh12345678 jwt eyJabcdefgh.ijklmnopqrstuv.wxyz12345678 '
      + 'url postgres://user:hunter2@db:5432/x key -----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----';
    const out = redactString(line);
    expect(out).not.toContain('abcdefgh12345678');
    expect(out).not.toContain('hunter2');
    expect(out).not.toContain('PRIVATE KEY-----\nabc');
  });
});

describe('mail bounce webhook', () => {
  const secret = 'test-signing-secret';
  const body = JSON.stringify({ type: 'hard_bounce', email: 'Dead@Example.com', message_id: 'm1' });
  it('verifies a fresh signature and refuses stale or wrong ones', () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = `sha256=${signBounce(secret, ts, body)}`;
    expect(verifyBounceSignature(secret, ts, body, sig, Date.now())).toBe(true);
    expect(verifyBounceSignature(secret, ts, body + 'x', sig, Date.now())).toBe(false);
    expect(verifyBounceSignature(secret, String(Number(ts) - 3600), body,
      `sha256=${signBounce(secret, String(Number(ts) - 3600), body)}`, Date.now())).toBe(false);
    expect(verifyBounceSignature('', ts, body, sig, Date.now())).toBe(false);
  });
  it('normalises generic, Resend, SendGrid, Mailgun and SES shapes', () => {
    expect(normaliseBounceEvents('generic', JSON.parse(body)))
      .toEqual([{ kind: 'hard_bounce', address: 'dead@example.com', messageId: 'm1', detail: '' }]);
    expect(normaliseBounceEvents('resend', { type: 'email.complained', data: { to: ['a@b.co'], email_id: 'e1' } })[0]?.kind)
      .toBe('complaint');
    expect(normaliseBounceEvents('sendgrid', [{ event: 'spamreport', email: 'a@b.co' }])[0]?.kind).toBe('complaint');
    expect(normaliseBounceEvents('mailgun', { 'event-data': { event: 'failed', severity: 'permanent', recipient: 'a@b.co' } })[0]?.kind)
      .toBe('hard_bounce');
    const ses = { Message: JSON.stringify({ bounce: { bounceType: 'Permanent', bouncedRecipients: [{ emailAddress: 'a@b.co' }] }, mail: { messageId: 's1' } }) };
    expect(normaliseBounceEvents('ses', ses)[0]).toMatchObject({ kind: 'hard_bounce', address: 'a@b.co' });
    expect(normaliseBounceEvents('generic', { type: 'delivered', email: 'a@b.co' })).toEqual([]);
    expect(normaliseBounceEvents('generic', { type: 'hard_bounce', email: 'not-an-address' })).toEqual([]);
  });
  it('dedup key is stable for a redelivery and differs per event', () => {
    const e = { kind: 'hard_bounce' as const, address: 'a@b.co', messageId: 'm1', detail: '' };
    expect(bounceDedupKey('generic', e, body)).toBe(bounceDedupKey('generic', e, body));
    expect(bounceDedupKey('generic', { ...e, kind: 'complaint' }, body)).not.toBe(bounceDedupKey('generic', e, body));
  });
});

describe('build guard', () => {
  it('classifies only the three build doors', () => {
    expect(buildDoorOf('POST', '/api/v1/settings/connect-mobile-build/dispatch')).toBe('dispatch');
    expect(buildDoorOf('POST', '/api/v1/connect-mobile/build-inventory')).toBe('exchange');
    expect(buildDoorOf('POST', '/api/v1/connect-mobile/build-release')).toBe('release');
    expect(buildDoorOf('GET', '/api/v1/connect-mobile/build-inventory')).toBeNull();
    expect(buildDoorOf('POST', '/api/v1/connect-mobile/sync/actions')).toBeNull();
  });
  it('limits bursts inside the window and recovers after it', () => {
    let now = 1_000_000;
    const limiter = new SlidingWindowLimiter(() => now);
    const { limit, windowMs } = limitFor('exchange', BUILD_LIMITS_DEFAULT);
    for (let i = 0; i < limit; i++) expect(limiter.allow('k', limit, windowMs)).toBe(true);
    expect(limiter.allow('k', limit, windowMs)).toBe(false);
    expect(limiter.allow('other', limit, windowMs)).toBe(true);
    now += windowMs + 1;
    expect(limiter.allow('k', limit, windowMs)).toBe(true);
  });
});

describe('secret registry', () => {
  it('every fixed secret has its own module and a rotation path', () => {
    for (const d of SECRET_DEFS) {
      expect(d.moduleKey).toMatch(/^admin\.secret_/);
      expect(['rewrap', 'generate', 'replace']).toContain(d.rotation);
    }
    expect(secretDef('transport.smtp')?.moduleKey).toBe('admin.secret_smtp');
    expect(secretDef('integrations.zoom')?.moduleKey).toBe('admin.secret_integrations');
    expect(secretDef('nope')).toBeNull();
    expect(secretDef('integrations.Bad Key!')).toBeNull();
  });
});

describe('server_url allowlist: exact origin, fail closed', () => {
  const allow = ['https://pmis.example.com', 'https://eu.example.com:8443'];
  it('accepts only exact normalised members', () => {
    expect(checkServerUrl('https://pmis.example.com', allow)).toEqual({ ok: true, origin: 'https://pmis.example.com' });
    expect(checkServerUrl('HTTPS://PMIS.Example.COM/', allow).ok).toBe(true);
    expect(checkServerUrl('https://eu.example.com:8443', allow).ok).toBe(true);
    expect(checkServerUrl('https://eu.example.com', allow)).toEqual({ ok: false, reason: 'not_allowlisted' });
    expect(checkServerUrl('https://sub.pmis.example.com', allow).ok).toBe(false);
    expect(checkServerUrl('https://pmis.example.com.evil.com', allow).ok).toBe(false);
  });
  it('refuses everything when the allowlist is empty', () => {
    expect(checkServerUrl('https://pmis.example.com', [])).toEqual({ ok: false, reason: 'allowlist_empty' });
  });
  it('refuses non-origin values', () => {
    for (const bad of ['http://pmis.example.com', 'https://pmis.example.com/path',
      'https://user:pass@pmis.example.com', 'https://pmis.example.com?q=1',
      'https://*.example.com', 'javascript:alert(1)', '', 42, null]) {
      expect(normaliseServerOrigin(bad)).toBeNull();
    }
    expect(normaliseServerOrigin('https://pmis.example.com:443/')).toBe('https://pmis.example.com');
  });
  it('parses, de-duplicates and caps the configured list', () => {
    expect(parseServerUrlAllowlist(['https://a.example.com/', 'https://A.example.com']))
      .toEqual({ ok: true, origins: ['https://a.example.com'] });
    expect(parseServerUrlAllowlist(['not-a-url']).ok).toBe(false);
    expect(parseServerUrlAllowlist('https://a.example.com').ok).toBe(false);
    expect(parseServerUrlAllowlist(Array.from({ length: 21 }, (_, i) => `https://h${i}.example.com`)).ok).toBe(false);
  });
});

describe('fine-grained PAT: Actions write on the one build repository only', () => {
  it('classifies token kinds by issued prefix', () => {
    expect(classifyBuildToken(`github_pat_${'A'.repeat(40)}`)).toBe('fine_grained_pat');
    expect(classifyBuildToken(`ghp_${'A'.repeat(36)}`)).toBe('classic_pat');
    expect(classifyBuildToken(`gho_${'A'.repeat(36)}`)).toBe('oauth_or_app_token');
    expect(classifyBuildToken('hunter2')).toBe('unknown');
  });
  it('normalises the one build repository', () => {
    expect(normaliseBuildRepository('owner/build-repo')).toBe('owner/build-repo');
    expect(normaliseBuildRepository('')).toBe('');
    expect(normaliseBuildRepository('https://github.com/owner/repo')).toBeNull();
    expect(normaliseBuildRepository('owner/repo.git')).toBeNull();
    expect(normaliseBuildRepository('../etc')).toBeNull();
  });
  const good = {
    repoStatus: 200, repoFullName: 'owner/build-repo', workflowsStatus: 200,
    dispatchProbeStatuses: [422],
    forbidden: { contents: 403, issues: 403, pull_requests: 404, collaborators: 403, hooks: 404, actions_secrets: 403 },
  };
  it('passes only the exact Actions-only scope', () => {
    expect(evaluatePatProbes('owner/build-repo', good)).toEqual({ ok: true, findings: [] });
  });
  it('fails over-privilege, wrong repository and unproven write', () => {
    const over = evaluatePatProbes('owner/build-repo',
      { ...good, forbidden: { ...good.forbidden, contents: 200 } });
    expect(over.ok).toBe(false);
    expect(over.findings.join(' ')).toContain('over-privileged: contents');
    expect(evaluatePatProbes('owner/build-repo', { ...good, repoFullName: 'owner/other' }).ok).toBe(false);
    expect(evaluatePatProbes('owner/build-repo', { ...good, dispatchProbeStatuses: [403, 404] }).ok).toBe(false);
    expect(evaluatePatProbes('owner/build-repo', { ...good, workflowsStatus: 403 }).ok).toBe(false);
    expect(evaluatePatProbes('owner/build-repo', { ...good, forbidden: {} }).ok).toBe(false);
  });
});
