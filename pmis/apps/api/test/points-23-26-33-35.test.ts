import { describe, expect, it } from 'vitest';
import { generateVapidKeys, isVapidPrivateKey, isVapidPublicKey, vapidKeysUsable } from '../src/common/vapid-keys';
import { mailApiErrorForStatus, mailApiHostProblem, mailApiSendCall, MailApiError, type MailApiConfig } from '../src/mail/mail-api';
import {
  buildTokenRefreshRequest,
  fromGoogleEvent,
  fromOutlookEvent,
  planCalendarSync,
  resolveConflict,
  toGoogleEvent,
  toOutlookEvent,
  type CanonicalEvent,
} from '../src/calendar/calendar-sync';
import { circuitState, deadLetterReplayable, retryDelayMs, summarizeJobs, type JobRow } from '../src/jobs/job-monitor';
import { CONNECTOR_TEMPLATES, connectorTemplate, evaluateSmokeGate, healthStatus } from '../src/integrations/framework/connector-templates';

/** Points 23-26 and 33-35: VAPID generation, email API providers, calendar sync, job monitor, templates/smoke gate. */

describe('vapid generation (23)', () => {
  it('generates a usable P-256 pair in the stored shapes', () => {
    const k = generateVapidKeys();
    expect(isVapidPublicKey(k.publicKey)).toBe(true);
    expect(isVapidPrivateKey(k.privateKey)).toBe(true);
    expect(vapidKeysUsable(k)).toBe(true);
    expect(k.publicKey).toHaveLength(87);
    expect(k.privateKey).toHaveLength(43);
    expect(generateVapidKeys().publicKey).not.toBe(k.publicKey);
  });
  it('rejects malformed keys', () => {
    expect(isVapidPublicKey('nope')).toBe(false);
    expect(isVapidPrivateKey('nope')).toBe(false);
  });
});

describe('email api providers (24)', () => {
  const msg = { to: 'a@example.test', subject: 'Hi', text: 'Body' };
  const base = { fromName: '', domain: '', apiBase: '', timeoutMs: 1000 };
  it('builds the Resend, SendGrid and Mailgun requests in the one mail-api module', () => {
    const r = mailApiSendCall({ ...base, provider: 'resend', apiKey: 're_x', fromAddress: 'noreply@example.test' }, msg);
    expect(`${r.base}${r.path}`).toBe('https://api.resend.com/emails');
    expect(r.headers.authorization).toBe('Bearer re_x');
    const s = mailApiSendCall({ ...base, provider: 'sendgrid', apiKey: 'SG.x', fromAddress: 'noreply@example.test', fromName: 'ALM Platform' }, msg);
    expect(`${s.base}${s.path}`).toBe('https://api.sendgrid.com/v3/mail/send');
    expect(JSON.parse(s.body as string).from).toEqual({ email: 'noreply@example.test', name: 'ALM Platform' });
    const m = mailApiSendCall({ ...base, provider: 'mailgun', apiKey: 'key-x', fromAddress: 'noreply@example.test', domain: 'mg.example.test' }, msg);
    expect(`${m.base}${m.path}`).toBe('https://api.mailgun.net/v3/mg.example.test/messages');
    expect(m.headers.authorization?.startsWith('Basic ')).toBe(true);
    expect(m.body).toContain('to=a%40example.test');
  });
  it('classifies permanent and retryable provider answers without leaking the key', () => {
    const cfg: MailApiConfig = { ...base, provider: 'resend', apiKey: 're_secret', fromAddress: 'noreply@example.test' };
    expect(mailApiErrorForStatus(cfg, { status: 422, headers: {} })).toMatchObject({ permanent: true, status: 422 });
    expect(mailApiErrorForStatus(cfg, { status: 429, headers: { 'retry-after': '30' } }))
      .toMatchObject({ permanent: false, retryAfterMs: 30_000 });
    expect(mailApiHostProblem({ ...cfg, apiBase: 'https://evil.example.test' })).toContain('refused');
    try {
      mailApiSendCall(cfg, { ...msg, to: 'bad\naddress' });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(MailApiError);
      expect((e as Error).message).not.toContain('re_secret');
    }
  });
});

const ev = (over: Partial<CanonicalEvent>): CanonicalEvent => ({
  id: 'e1',
  externalId: 'x1',
  title: 'Site visit',
  description: null,
  location: null,
  startsAt: '2026-12-23T09:00:00Z',
  endsAt: '2026-12-23T10:00:00Z',
  allDay: false,
  attendees: ['a@example.test'],
  updatedAt: '2026-12-22T10:00:00Z',
  deleted: false,
  etag: null,
  ...over,
});

describe('calendar sync (25)', () => {
  it('maps canonical events to and from Google and Outlook', () => {
    const g = toGoogleEvent(ev({}));
    expect((g.extendedProperties as { private: { internal_id: string } }).private.internal_id).toBe('e1');
    const back = fromGoogleEvent({ id: 'x1', summary: 'Site visit', start: { dateTime: '2026-12-23T09:00:00Z' }, end: { dateTime: '2026-12-23T10:00:00Z' }, updated: '2026-12-22T10:00:00Z', extendedProperties: { private: { internal_id: 'e1' } } });
    expect(back).toMatchObject({ id: 'e1', externalId: 'x1', title: 'Site visit', deleted: false });
    const o = toOutlookEvent(ev({}));
    expect(o.transactionId).toBe('e1');
    const oback = fromOutlookEvent({ id: 'x9', subject: 'Site visit', transactionId: 'e1', start: { dateTime: '2026-12-23T09:00:00' }, end: { dateTime: '2026-12-23T10:00:00' }, lastModifiedDateTime: '2026-12-22T10:00:00Z', isCancelled: true });
    expect(oback).toMatchObject({ id: 'e1', externalId: 'x9', deleted: true });
  });
  it('plans create/update/delete by direction and resolves conflicts by stamp', () => {
    expect(resolveConflict(ev({}), ev({ updatedAt: '2026-12-22T11:00:00Z' }))).toBe('external');
    expect(resolveConflict(ev({ deleted: true }), ev({}))).toBe('internal');
    const plan = planCalendarSync(
      [ev({}), ev({ id: 'e2', externalId: null })],
      [ev({ updatedAt: '2026-12-22T11:00:00Z' }), ev({ id: 'e3', externalId: 'e3' })],
      'two_way',
    );
    expect(plan.map((a) => a.kind).sort()).toEqual(['create_external', 'create_internal', 'update_internal']);
    const oneWay = planCalendarSync([ev({})], [ev({ updatedAt: '2026-12-22T11:00:00Z' })], 'to_external');
    expect(oneWay[0]?.kind).toBe('noop');
    // Deletion paths: cancelled internal with no external copy left, linked
    // external deleted on the provider, and an orphan external copy whose
    // internal meeting was hard-deleted all delete, never resurrect.
    expect(planCalendarSync([ev({ deleted: true })], [], 'two_way').map((a) => a.kind))
      .toEqual(['delete_external']);
    expect(planCalendarSync([ev({})], [], 'two_way').map((a) => a.kind))
      .toEqual(['delete_internal']);
    expect(planCalendarSync([ev({})], [], 'to_external').map((a) => a.kind))
      .toEqual(['create_external']);
    expect(planCalendarSync([], [ev({})], 'two_way').map((a) => a.kind))
      .toEqual(['delete_external']);
    expect(planCalendarSync([], [ev({ deleted: true })], 'two_way').map((a) => a.kind))
      .toEqual(['delete_external']);
    expect(planCalendarSync([], [ev({ id: 'x9', externalId: 'x9', deleted: true })], 'two_way'))
      .toEqual([]);
  });
  it('builds token refresh requests', () => {
    const g = buildTokenRefreshRequest('google', { clientId: 'cid', clientSecret: 'sec', refreshToken: 'rt' });
    expect(g.url).toBe('https://oauth2.googleapis.com/token');
    expect(g.body).toContain('grant_type=refresh_token');
    const o = buildTokenRefreshRequest('outlook', { clientId: 'cid', clientSecret: 'sec', refreshToken: 'rt', tenant: 't1' });
    expect(o.url).toContain('/t1/oauth2/v2.0/token');
  });
});

describe('job monitor (26, 33)', () => {
  const row = (over: Partial<JobRow>): JobRow => ({
    code: 'ext_sync',
    state: 'succeeded',
    attempts: 1,
    maxAttempts: 5,
    queuedAt: '2026-12-22T10:00:00Z',
    finishedAt: '2026-12-22T10:01:00Z',
    lastError: null,
    ...over,
  });
  it('summarizes states, loops and health', () => {
    const s = summarizeJobs(
      [row({}), row({ code: 'jira_sync', state: 'dead', attempts: 5 }), row({ code: 'approval_escalation', state: 'queued', finishedAt: null })],
      new Date('2026-12-22T10:10:00Z'),
    );
    expect(s.byState).toMatchObject({ succeeded: 1, dead: 1, queued: 1 });
    expect(s.deadLetters).toBe(1);
    expect(s.health).toBe('failing');
    expect(s.loops.find((l) => l.code === 'jira_sync')?.state).toBe('failing');
    expect(s.loops.find((l) => l.code === 'sales_readiness')?.state).toBe('idle');
  });
  it('backs off retries, gates dead-letter replay and derives circuit state', () => {
    expect(retryDelayMs('ext_sync', 3)).toBeGreaterThan(retryDelayMs('ext_sync', 1));
    expect(retryDelayMs('ext_sync', 99)).toBeLessThanOrEqual(30 * 60_000 * 1.2);
    expect(deadLetterReplayable(row({ state: 'dead', attempts: 3 }), 10)).toBe(true);
    expect(deadLetterReplayable(row({ state: 'dead', attempts: 10 }), 10)).toBe(false);
    const recent = [0, 1, 2].map((i) => ({ ok: false, at: `2026-12-22T10:0${i}:00Z` }));
    expect(circuitState(recent, { failureThreshold: 3, openMs: 300_000, now: new Date('2026-12-22T10:03:00Z') })).toBe('open');
    expect(circuitState(recent, { failureThreshold: 3, openMs: 300_000, now: new Date('2026-12-22T10:20:00Z') })).toBe('half_open');
    expect(circuitState(recent.slice(0, 2), { failureThreshold: 3, openMs: 300_000, now: new Date() })).toBe('closed');
  });
});

describe('templates and smoke gate (33)', () => {
  it('ships unified-catalog templates for the mail API providers beside the rest', () => {
    for (const key of ['email_resend', 'email_sendgrid', 'email_mailgun', 'smtp', 'calendar_sync', 'push']) {
      expect(connectorTemplate(key), key).not.toBeNull();
    }
    expect(CONNECTOR_TEMPLATES.length).toBeGreaterThanOrEqual(20);
    expect(connectorTemplate('email_mailgun')?.required_config).toContain('domain');
  });
  it('blocks enabling until every smoke check ran and passed', () => {
    const template = connectorTemplate('email_sendgrid')!;
    const blocked = evaluateSmokeGate(template, [
      { name: 'settings_complete', ok: true, detail: '' },
      { name: 'connection', ok: false, detail: 'auth_failed' },
    ]);
    expect(blocked.ok).toBe(false);
    expect(blocked.failed_checks).toContain('connection');
    expect(blocked.missing_checks).toContain('webhook_signature');
    const ok = evaluateSmokeGate(template,
      template.smoke_checks.map((name) => ({ name, ok: true, detail: '' })));
    expect(ok).toMatchObject({ ok: true, missing_checks: [], failed_checks: [] });
    expect(healthStatus({ enabled: true, lastTestStatus: 'ok', smokeStatus: 'passed',
      lastErrorAt: null, lastSuccessAt: '2026-12-22T09:00:00Z', expiry: 'ok' })).toBe('healthy');
    expect(healthStatus({ enabled: false, lastTestStatus: null, smokeStatus: null,
      lastErrorAt: null, lastSuccessAt: null, expiry: 'unknown' })).toBe('disabled');
  });
});

