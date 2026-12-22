import { describe, expect, it } from 'vitest';
import { generateVapidKeys, isVapidPrivateKey, isVapidPublicKey, vapidKeysUsable } from '../src/common/vapid-keys';
import { buildEmailApiRequest, emailApiSend, EmailApiError } from '../src/mail/email-api';
import {
  buildTokenRefreshRequest,
  calendarListUrl,
  fromGoogleEvent,
  fromOutlookEvent,
  planCalendarSync,
  resolveConflict,
  toGoogleEvent,
  toOutlookEvent,
  type CanonicalEvent,
} from '../src/calendar/calendar-sync';
import { circuitState, deadLetterReplayable, retryDelayMs, summarizeJobs, type JobRow } from '../src/jobs/job-monitor';
import { CONNECTOR_TEMPLATES, connectorHealthWord, evaluateSmokeGate, templateByKey } from '../src/integrations/framework/connector-templates';
import { buildHeartbeatPing, heartbeatAlert, heartbeatDue, restoreTestAlert, restoreTestDue } from '../src/health/heartbeat';

/** Points 23-26 and 33-35: VAPID generation, email API providers, calendar sync, job monitor, templates/smoke gate, heartbeat/restore. */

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
  it('builds the Resend, SendGrid and Mailgun requests', () => {
    const r = buildEmailApiRequest({ provider: 'resend', apiKey: 're_x', fromAddress: 'noreply@example.test', timeoutMs: 1000 }, msg);
    expect(r.url).toBe('https://api.resend.com/emails');
    expect(r.headers.authorization).toBe('Bearer re_x');
    const s = buildEmailApiRequest({ provider: 'sendgrid', apiKey: 'SG.x', fromAddress: 'noreply@example.test', fromName: 'Sham', timeoutMs: 1000 }, msg);
    expect(s.url).toBe('https://api.sendgrid.com/v3/mail/send');
    expect(JSON.parse(s.body).from).toEqual({ email: 'noreply@example.test', name: 'Sham' });
    const m = buildEmailApiRequest({ provider: 'mailgun', apiKey: 'key-x', fromAddress: 'noreply@example.test', domain: 'mg.example.test', timeoutMs: 1000 }, msg);
    expect(m.url).toBe('https://api.mailgun.net/v3/mg.example.test/messages');
    expect(m.headers.authorization?.startsWith('Basic ')).toBe(true);
    expect(m.body).toContain('to=a%40example.test');
  });
  it('classifies permanent and retryable provider answers without leaking the key', async () => {
    const cfg = { provider: 'resend' as const, apiKey: 're_secret', fromAddress: 'noreply@example.test', timeoutMs: 1000 };
    await expect(emailApiSend(cfg, msg, async () => ({ status: 422, text: async () => 'bad' }))).rejects.toMatchObject({ permanent: true, status: 422 });
    await expect(emailApiSend(cfg, msg, async () => ({ status: 429, text: async () => 'slow' }))).rejects.toMatchObject({ permanent: false });
    const ok = await emailApiSend(cfg, msg, async () => ({ status: 200, text: async () => '{"id":"em_1"}' }));
    expect(ok.messageId).toBe('em_1');
    try {
      buildEmailApiRequest(cfg, { ...msg, to: 'bad\naddress' });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(EmailApiError);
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
    expect((g.extendedProperties as { private: { sham_internal_id: string } }).private.sham_internal_id).toBe('e1');
    const back = fromGoogleEvent({ id: 'x1', summary: 'Site visit', start: { dateTime: '2026-12-23T09:00:00Z' }, end: { dateTime: '2026-12-23T10:00:00Z' }, updated: '2026-12-22T10:00:00Z', extendedProperties: { private: { sham_internal_id: 'e1' } } });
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
      [ev({ updatedAt: '2026-12-22T11:00:00Z' }), ev({ id: 'e3', externalId: 'x3' })],
      'two_way',
    );
    expect(plan.map((a) => a.kind).sort()).toEqual(['create_external', 'create_internal', 'update_internal']);
    const oneWay = planCalendarSync([ev({})], [ev({ updatedAt: '2026-12-22T11:00:00Z' })], 'to_external');
    expect(oneWay[0]?.kind).toBe('noop');
  });
  it('builds token refresh and delta list requests', () => {
    const g = buildTokenRefreshRequest('google', { clientId: 'cid', clientSecret: 'sec', refreshToken: 'rt' });
    expect(g.url).toBe('https://oauth2.googleapis.com/token');
    expect(g.body).toContain('grant_type=refresh_token');
    const o = buildTokenRefreshRequest('outlook', { clientId: 'cid', clientSecret: 'sec', refreshToken: 'rt', tenant: 't1' });
    expect(o.url).toContain('/t1/oauth2/v2.0/token');
    expect(calendarListUrl('google', 'primary', 'tok')).toContain('syncToken=tok');
    expect(calendarListUrl('outlook', 'cal1', null)).toContain('/calendars/cal1/events/delta');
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
  it('ships templates for every connector in scope', () => {
    for (const key of ['web_push_vapid', 'email_resend', 'email_sendgrid', 'email_mailgun', 'calendar_google', 'calendar_outlook', 'heartbeat_monitor']) {
      expect(templateByKey(key), key).not.toBeNull();
    }
    expect(CONNECTOR_TEMPLATES.length).toBe(7);
  });
  it('blocks enabling until test, scopes and webhook pass; warns on near expiry', () => {
    const now = new Date('2026-12-22T10:00:00Z');
    const blocked = evaluateSmokeGate({
      configured: true, enabled: false, lastTestStatus: 'auth_failed', lastTestAt: null,
      scopesGranted: [], scopesRequired: ['mail.send'], secretExpiresAt: '2026-12-25T10:00:00Z',
      webhookRegistered: false, webhookRequired: true, now,
    });
    expect(blocked.canEnable).toBe(false);
    expect(blocked.blockers).toContain('connection_test_not_passed');
    expect(blocked.warnings).toContain('secret_expires_within_14_days');
    const ok = evaluateSmokeGate({
      configured: true, enabled: true, lastTestStatus: 'ok', lastTestAt: '2026-12-22T09:00:00Z',
      scopesGranted: ['mail.send'], scopesRequired: ['mail.send'], secretExpiresAt: null,
      webhookRegistered: true, webhookRequired: true, now,
    });
    expect(ok).toMatchObject({ canEnable: true, healthy: true, blockers: [] });
    expect(connectorHealthWord([ok, blocked])).toBe('degraded');
    expect(connectorHealthWord([])).toBe('idle');
  });
});

describe('heartbeat and restore (35)', () => {
  const cfg = { enabled: true, pingUrl: 'https://monitor.example.test/ping', intervalMinutes: 5, graceMinutes: 5 };
  const state = { lastPingAt: '2026-12-22T10:00:00Z', lastPingOk: true, lastRestoreTestAt: '2026-12-15T10:00:00Z', lastRestoreTestOk: true };
  it('pings when due, alerts on silence, and schedules the weekly restore test', () => {
    expect(heartbeatDue(cfg, state, new Date('2026-12-22T10:06:00Z'))).toBe(true);
    expect(heartbeatDue(cfg, state, new Date('2026-12-22T10:02:00Z'))).toBe(false);
    expect(heartbeatAlert(cfg, state, new Date('2026-12-22T10:11:00Z'))).toBe(true);
    expect(heartbeatAlert(cfg, { ...state, lastPingOk: false }, new Date('2026-12-22T10:01:00Z'))).toBe(true);
    expect(restoreTestDue(state, new Date('2026-12-22T10:00:00Z'))).toBe(true);
    expect(restoreTestAlert({ ...state, lastRestoreTestOk: false }, new Date('2026-12-22T10:00:00Z'))).toBe(true);
    const ping = buildHeartbeatPing(cfg, { status: 'ok', checks: { database: 'ok' } });
    expect(ping.url).toBe('https://monitor.example.test/ping');
    expect(ping.body).toContain('"status":"ok"');
    expect(() => buildHeartbeatPing({ ...cfg, pingUrl: 'http://monitor.example.test/ping' }, { status: 'ok', checks: {} })).toThrow();
  });
});
