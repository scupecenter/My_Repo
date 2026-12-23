import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  adaptiveBackoffSeconds, feedbackDedupKey, healthState, maskIdentity,
  normaliseFeedback, normaliseIdentity, oauthRefreshDue, parseRetryAfter,
  permanentFailureKind, signFeedback, suppressionDecision, suppressionSettings,
  verifyFeedbackSignature,
} from '../src/integrations/self-healing/suppression';
import { refreshTokens } from '../src/integrations/framework/oauth';

/**
 * Items 03 + AUTO-01 (migration 12702): unified bounce/suppression for
 * every outbound channel and connector self-healing. Pure rules plus the
 * migration contract; the negative paths (unknown payload, bad
 * signature, policy off, credential failure not suppressing) are pinned.
 */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(
  join(__dirname, '..', 'prisma', 'migrations', '12702_outbound_suppression_self_healing', 'migration.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'db', 'sql', '12702_outbound_suppression_self_healing.sql'), 'utf8');
const guard = readFileSync(
  join(__dirname, '..', 'prisma', 'migrations',
    '999945_outbound_suppression_self_healing_guard', 'migration.sql'), 'utf8');
const guardMirror = readFileSync(
  join(root, 'db', 'sql', '999945_outbound_suppression_self_healing_guard.sql'), 'utf8');

describe('unified identity (03)', () => {
  it('normalises every channel the same way at feedback and send time', () => {
    expect(normaliseIdentity('email', '  User@Example.COM ')).toBe('user@example.com');
    expect(normaliseIdentity('sms', '+20 100-123-4567')).toBe('+201001234567');
    expect(normaliseIdentity('whatsapp', '201001234567')).toBe('+201001234567');
    expect(normaliseIdentity('telegram', '@SomeUser')).toBe('@someuser');
    expect(normaliseIdentity('webhook', 'https://Hooks.Example.com/path?sig=secret#x'))
      .toBe('https://hooks.example.com/path');
    expect(normaliseIdentity('in_app', 'AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE'))
      .toBe('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
    expect(normaliseIdentity('custom_crm', 'https://crm.example/hook')).toBe('https://crm.example/hook');
  });

  it('refuses shapes the channel cannot address (negative path)', () => {
    expect(normaliseIdentity('email', 'not-an-address')).toBeNull();
    expect(normaliseIdentity('sms', '123')).toBeNull();
    expect(normaliseIdentity('webhook', 'http://hooks.example.com/x')).toBeNull();
    expect(normaliseIdentity('nope', 'user@example.com')).toBeNull();
    expect(maskIdentity('email', 'user@example.com')).toBe('us…@example.com');
  });
});

describe('feedback normalisation for every channel (03)', () => {
  it('email provider shapes feed the one list', () => {
    expect(normaliseFeedback('email', 'resend',
      { type: 'email.bounced', data: { to: ['a@example.com'], email_id: 'e1' } })[0])
      .toMatchObject({ kind: 'hard_bounce', identity: 'a@example.com' });
    expect(normaliseFeedback('email', 'sendgrid',
      [{ event: 'spamreport', email: 'b@example.com', sg_message_id: 's1' }])[0])
      .toMatchObject({ kind: 'complaint' });
  });

  it('sms/whatsapp/telegram/push/webhook shapes', () => {
    expect(normaliseFeedback('sms', 'twilio',
      { MessageStatus: 'undelivered', To: '+201001234567', MessageSid: 'SM1', ErrorCode: '30005' })[0])
      .toMatchObject({ kind: 'invalid_recipient', identity: '+201001234567' });
    expect(normaliseFeedback('sms', 'twilio',
      { MessageStatus: 'failed', To: '+201001234567', ErrorCode: '21610' })[0])
      .toMatchObject({ kind: 'unsubscribed' });
    expect(normaliseFeedback('whatsapp', 'meta', {
      entry: [{ changes: [{ value: { statuses: [{
        status: 'failed', recipient_id: '201001234567', id: 'w1',
        errors: [{ code: 131026, title: 'undeliverable' }],
      }] } }] }],
    })[0]).toMatchObject({ kind: 'invalid_recipient', identity: '+201001234567' });
    expect(normaliseFeedback('telegram', 'telegram',
      { my_chat_member: { chat: { id: 12345678 }, new_chat_member: { status: 'kicked' } } })[0])
      .toMatchObject({ kind: 'blocked', identity: '12345678' });
    expect(normaliseFeedback('web_push', 'generic',
      { type: 'gone', endpoint: 'https://push.example/sub/1' })[0])
      .toMatchObject({ kind: 'gone' });
    expect(normaliseFeedback('webhook', 'generic',
      { type: 'dropped', target: 'https://hooks.example.com/x' })[0])
      .toMatchObject({ kind: 'dropped' });
  });

  it('unknown shapes record nothing, never a guess (negative path)', () => {
    expect(normaliseFeedback('email', 'x', { hello: 'world' })).toEqual([]);
    expect(normaliseFeedback('sms', 'twilio', { MessageStatus: 'delivered', To: '+201001234567' })).toEqual([]);
    expect(normaliseFeedback('whatsapp', 'meta', {
      entry: [{ changes: [{ value: { statuses: [{ status: 'delivered', recipient_id: '201001234567' }] } }] }],
    })).toEqual([]);
  });

  it('signed intake verifies and rejects a bad signature / stale timestamp', () => {
    const body = '{"type":"hard_bounce"}';
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = `sha256=${signFeedback('secret-0123456789', ts, body)}`;
    expect(verifyFeedbackSignature('secret-0123456789', ts, body, sig, Date.now())).toBe(true);
    expect(verifyFeedbackSignature('secret-0123456789', ts, body, 'sha256=deadbeef', Date.now())).toBe(false);
    expect(verifyFeedbackSignature('secret-0123456789', '1000000000', body, sig, Date.now())).toBe(false);
    const e = normaliseFeedback('email', 'generic',
      { type: 'hard_bounce', email: 'a@example.com' })[0]!;
    expect(feedbackDedupKey(e, body)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('suppression policy (03)', () => {
  const cfg = suppressionSettings({});
  it('hard kinds suppress at once, soft only at the threshold', () => {
    expect(suppressionDecision(cfg, 'email', 'hard_bounce', 0)).toBe('suppress');
    expect(suppressionDecision(cfg, 'sms', 'soft_bounce', 0)).toBe('record_only');
    expect(suppressionDecision(cfg, 'sms', 'soft_bounce', 2)).toBe('suppress');
  });
  it('channel/kind/master switches record only (negative path)', () => {
    expect(suppressionDecision(suppressionSettings({ enabled: false }), 'email', 'hard_bounce', 0))
      .toBe('record_only');
    expect(suppressionDecision(suppressionSettings({ channels: { sms: false } }), 'sms', 'hard_bounce', 0))
      .toBe('record_only');
  });
  it('permanent recipient failures suppress; our credential/rate failures do not', () => {
    expect(permanentFailureKind('sms', 400)).toBe('invalid_recipient');
    expect(permanentFailureKind('webhook', 410)).toBe('gone');
    expect(permanentFailureKind('chat', 404)).toBe('gone');
    expect(permanentFailureKind('sms', 401)).toBeNull();
    expect(permanentFailureKind('sms', 429)).toBeNull();
    expect(permanentFailureKind('webhook', 500)).toBeNull();
  });
});

describe('adaptive backoff and OAuth due (AUTO-01)', () => {
  const cfg = { backoff_base_seconds: 30, backoff_max_seconds: 3600 };
  it('Retry-After wins, bounded by base and ceiling', () => {
    expect(parseRetryAfter('120', Date.now())).toBe(120);
    expect(adaptiveBackoffSeconds(cfg, 0, 120, 'd1')).toBe(120);
    expect(adaptiveBackoffSeconds(cfg, 0, 5, 'd1')).toBe(30);
    expect(adaptiveBackoffSeconds(cfg, 0, 999999, 'd1')).toBe(3600);
  });
  it('exponential with deterministic jitter, capped', () => {
    const a = adaptiveBackoffSeconds(cfg, 2, null, 'delivery-1');
    expect(a).toBe(adaptiveBackoffSeconds(cfg, 2, null, 'delivery-1'));
    expect(a).toBeGreaterThanOrEqual(120);
    expect(adaptiveBackoffSeconds(cfg, 20, null, 'delivery-1')).toBeLessThanOrEqual(3600);
  });
  it('oauth refresh due inside the lead window only with a refresh token', () => {
    const now = Date.now();
    expect(oauthRefreshDue(new Date(now + 10 * 60_000), now, 30, true)).toBe(true);
    expect(oauthRefreshDue(new Date(now + 60 * 60_000), now, 30, true)).toBe(false);
    expect(oauthRefreshDue(new Date(now - 1000), now, 30, false)).toBe(false);
    expect(oauthRefreshDue(null, now, 30, true)).toBe(false);
  });
  it('health states: down on open circuit/expired refresh, degraded on DLQ', () => {
    expect(healthState({ enabled: true, circuitState: 'open', deadLetters: 0, degradedThreshold: 10 })).toBe('down');
    expect(healthState({ enabled: true, oauthRefreshStatus: 'expired', deadLetters: 0, degradedThreshold: 10 })).toBe('down');
    expect(healthState({ enabled: true, deadLetters: 10, degradedThreshold: 10 })).toBe('degraded');
    expect(healthState({ enabled: false, deadLetters: 0, degradedThreshold: 10 })).toBe('disabled');
    expect(healthState({ enabled: true, circuitState: 'closed', deadLetters: 0, degradedThreshold: 10 })).toBe('ok');
  });
  it('oauth token 429 is classified rate_limited after bounded retry', async () => {
    const provider = {
      authorizeUrl: 'https://provider.example/authorize',
      tokenUrl: 'https://provider.example/token',
      clientId: 'client', scopes: [], redirectUri: 'https://app.example/callback',
    };
    const fetchFn = async () => ({
      status: 429, text: async () => '{}',
      headers: { get: () => '3600' },
    });
    await expect(refreshTokens(provider, 'secret', 'rt', fetchFn))
      .rejects.toMatchObject({ failure: 'rate_limited' });
  });
});

describe('migration 12702 contract', () => {
  it('migration and db/sql mirror are byte-identical', () => {
    expect(mirror).toBe(migration);
    expect(guardMirror).toBe(guard);
  });
  it('fresh-database replay: late targets are guarded in 12702, bound in 999945', () => {
    // 12702 sorts before 612 (outbound_deliveries), 9639 (registry) and
    // 151 (data_reset_plan recreation): none of those steps may raise
    // on an empty database, and the job cadence is in the closed set.
    expect(migration).toContain("to_regclass('public.outbound_deliveries')");
    expect(migration).toContain("'hourly', true)");
    expect(migration).not.toContain("'every 5 minutes'");
    expect(migration).not.toContain('intfw_connections%ROWTYPE');
    expect(guard).toContain('CREATE TRIGGER z_outbound_suppression_guard BEFORE INSERT ON public.outbound_deliveries');
    expect(guard).toContain("('outbound.suppression', 'integrations'");
    expect(guard).toContain("('integrations.self_healing', 'integrations'");
    expect(guard).toContain("''outbound_suppressions''");
    expect(guard).toContain("''outbound_feedback_events'', ''connector_health_events''");
  });
  it('one suppression list, guarded and forced-RLS, all channels', () => {
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.outbound_suppressions');
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.outbound_feedback_events');
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.connector_health_events');
    expect(migration).toContain('FORCE ROW LEVEL SECURITY');
    for (const ch of ['in_app', 'email', 'sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat']) {
      expect(migration).toContain(`'${ch}'`);
    }
    expect(migration).toContain('custom_[a-z][a-z0-9_]{1,39}');
  });
  it('enforcement at enqueue and the #4375 bridge', () => {
    expect(migration).toContain('z_outbound_suppression_guard');
    expect(migration).toContain('z_mail_suppression_guard');
    expect(migration).toContain('mail_suppressions');
    expect(migration).toContain('outbound_is_suppressed');
    expect(migration).toContain('outbound_record_feedback');
  });
  it('mail<->outbound sync is continuous after activation, not a one-time bridge copy', () => {
    // 12702 replays before 99985, so the mail table is created here with
    // the identical definition and the triggers exist before the first
    // signed mail-bounce webhook can write.
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.mail_suppressions');
    expect(migration).toContain(
      "CHECK (reason IN ('hard_bounce', 'soft_bounce', 'complaint', 'dropped', 'manual'))");
    // Both directions, every write shape: suppress, release, delete.
    expect(migration).toContain('CREATE TRIGGER z_mail_suppression_sync');
    expect(migration).toContain('AFTER INSERT OR UPDATE OR DELETE ON public.mail_suppressions');
    expect(migration).toContain('EXECUTE FUNCTION public.mail_suppression_sync_trg()');
    expect(migration).toContain('CREATE TRIGGER z_outbound_suppression_sync');
    expect(migration).toContain('AFTER INSERT OR UPDATE OR DELETE ON public.outbound_suppressions');
    expect(migration).toContain('EXECUTE FUNCTION public.outbound_suppression_sync_trg()');
    // Loop guard is set for the mirror write and reset afterwards, so a
    // later genuine write in the same transaction still syncs.
    expect(migration).toContain("set_config('app.suppression_sync', '1', true)");
    expect(migration).toContain("set_config('app.suppression_sync', '', true)");
    // Kinds the mail list cannot name map onto its closed reason set.
    expect(migration).toContain('outbound_kind_to_mail_reason');
    expect(migration).toContain("WHEN 'invalid_recipient' THEN 'hard_bounce'");
    expect(migration).toContain("WHEN 'unsubscribed' THEN 'manual'");
    // Pre-existing divergence converges at install and on every tick.
    expect(migration).toContain('suppression_sync_reconcile_internal()');
    expect(migration).toContain('suppression_sync_reconcile()');
    const service = readFileSync(join(__dirname, '..', 'src', 'integrations',
      'self-healing', 'self-healing.service.ts'), 'utf8');
    expect(service).toContain('suppression_sync_reconcile()');
    expect(service).toContain('suppression_synced');
    // Enforcement reads the mail list too (belt to the triggers' braces).
    expect(migration).toContain('EXISTS (SELECT 1 FROM public.mail_suppressions m');
  });
  it('self-healing doors, job seed, settings and audit', () => {
    expect(migration).toContain('connector_self_healing');
    expect(migration).toContain('self_healing_oauth_due');
    expect(migration).toContain('outbound_defer_adaptive');
    expect(migration).toContain('connector_health_record');
    expect(migration).toContain('admin_dlq_replay');
    expect(migration).toContain('outbound.suppression');
    expect(migration).toContain('integrations.self_healing');
    expect(migration).toContain('outbound_suppressed');
    expect(migration).toContain('notify_emit');
  });
});
