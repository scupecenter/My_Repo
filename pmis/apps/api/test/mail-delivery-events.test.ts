import { createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  applyMailFieldMapping, mailActivationVerdict, mailProviderDeletePlan,
  mailProviderFingerprint, mailSecretHash, parseMailDeliveryEvents,
  verifyMailDeliverySignature, mailFieldMapping, MAIL_FIELD_MAPPING,
} from '../src/mail/mail-delivery-events';
import { buildEmailApiListRequest, buildEmailApiRequest, emailApiSend } from '../src/mail/email-api';
import { transportAllowlistProblem, MAIL_TRANSPORT_ALLOWLIST, CALENDAR_TRANSPORT_ALLOWLIST } from '../src/integrations/allowlist-pinned';

/** Package 7: Resend/SendGrid/Mailgun signed delivery events (mock payloads, no network). */
describe('mail delivery events', () => {
  it('normalises Resend bounce and suppresses', () => {
    const [e] = parseMailDeliveryEvents('resend', {
      type: 'email.bounced', created_at: '2026-12-27T00:00:00Z',
      data: { email_id: 'm1', to: ['a@example.com'] },
    });
    expect(e).toMatchObject({ kind: 'hard_bounce', messageId: 'm1', suppress: true, retryable: false });
    expect(e!.dedupeKey).toHaveLength(64);
  });
  it('normalises SendGrid batches and Mailgun temporary failure as retryable', () => {
    const sg = parseMailDeliveryEvents('sendgrid', [
      { event: 'delivered', sg_message_id: 's1', email: 'b@example.com', timestamp: 1 },
      { event: 'spamreport', sg_message_id: 's2', email: 'c@example.com', timestamp: 2 },
    ]);
    expect(sg.map((e) => e.kind)).toEqual(['delivered', 'complaint']);
    const [mg] = parseMailDeliveryEvents('mailgun', {
      'event-data': { event: 'failed', recipient: 'd@example.com', timestamp: 3,
        'delivery-status': { severity: 'temporary' },
        message: { headers: { 'message-id': 'g1' } } },
    });
    expect(mg).toMatchObject({ kind: 'soft_bounce', retryable: true, suppress: false });
  });
  it('verifies Mailgun and Resend signatures and refuses stale or forged ones', () => {
    const now = 1_800_000_000;
    const token = 'tok'; const ts = String(now);
    const sig = createHmac('sha256', 'key').update(ts + token).digest('hex');
    const body = JSON.stringify({ signature: { timestamp: ts, token, signature: sig } });
    expect(verifyMailDeliverySignature('mailgun', 'key', body, {}, now)).toBe(true);
    expect(verifyMailDeliverySignature('mailgun', 'wrong', body, {}, now)).toBe(false);
    expect(verifyMailDeliverySignature('mailgun', 'key', body, {}, now + 301)).toBe(false);

    const secret = 'whsec_' + Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');
    const raw = '{"type":"email.delivered"}';
    const expected = createHmac('sha256', Buffer.from(secret.slice(6), 'base64'))
      .update(`id1.${now}.${raw}`).digest('base64');
    expect(verifyMailDeliverySignature('resend', secret, raw,
      { 'svix-id': 'id1', 'svix-timestamp': String(now), 'svix-signature': `v1,${expected}` }, now)).toBe(true);
    expect(verifyMailDeliverySignature('resend', secret, raw + 'x',
      { 'svix-id': 'id1', 'svix-timestamp': String(now), 'svix-signature': `v1,${expected}` }, now)).toBe(false);
  });
  it('verifies SendGrid ECDSA signed event webhooks', () => {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const raw = '[{"event":"delivered"}]'; const ts = '1800000000';
    const signature = sign('sha256', Buffer.from(ts + raw), privateKey).toString('base64');
    const pem = publicKey.export({ type: 'spki', format: 'pem' }) as string;
    expect(verifyMailDeliverySignature('sendgrid', pem, raw, {
      'x-twilio-email-event-webhook-timestamp': ts,
      'x-twilio-email-event-webhook-signature': signature,
    })).toBe(true);
  });
  it('locks activation until a test passes for the exact fingerprint', () => {
    const fp = mailProviderFingerprint({ provider: 'resend', fromAddress: 'A@Example.com', secretSealed: true });
    expect(mailActivationVerdict({ enabled: true, fingerprint: fp, testedFingerprint: null, testOk: false }).allowed).toBe(false);
    expect(mailActivationVerdict({ enabled: true, fingerprint: fp, testedFingerprint: fp, testOk: true }).allowed).toBe(true);
    expect(mailActivationVerdict({ enabled: false, fingerprint: fp, testedFingerprint: null, testOk: false }).allowed).toBe(true);
    expect(mailProviderDeletePlan('mailgun')).toHaveLength(4);
  });
  it('field mapping suppresses bounce/complaint/unsubscribe only', () => {
    expect(mailFieldMapping('bounce')).toEqual({ local_outcome: 'bounced', suppress: true });
    expect(mailFieldMapping('complaint').suppress).toBe(true);
    expect(mailFieldMapping('unsubscribe').suppress).toBe(true);
    expect(mailFieldMapping('delivered').suppress).toBe(false);
    expect(mailFieldMapping('unknown-event')).toEqual({ local_outcome: 'recorded', suppress: false });
    expect(MAIL_FIELD_MAPPING.length).toBeGreaterThanOrEqual(8);
  });
  it('transport allowlist: only fixed official https hosts, no credentials/port tricks', () => {
    expect(transportAllowlistProblem('https://api.resend.com/emails', MAIL_TRANSPORT_ALLOWLIST)).toBeNull();
    expect(transportAllowlistProblem('https://api.eu.mailgun.net/v3/x/messages', MAIL_TRANSPORT_ALLOWLIST)).toBeNull();
    expect(transportAllowlistProblem('https://graph.microsoft.com/v1.0/me/calendars', CALENDAR_TRANSPORT_ALLOWLIST)).toBeNull();
    expect(transportAllowlistProblem('https://evil.example/emails', MAIL_TRANSPORT_ALLOWLIST)).toBe('host_not_allowlisted');
    expect(transportAllowlistProblem('https://api.resend.com.evil.example/emails', MAIL_TRANSPORT_ALLOWLIST)).toBe('host_not_allowlisted');
    expect(transportAllowlistProblem('http://api.resend.com/emails', MAIL_TRANSPORT_ALLOWLIST)).toBe('https_only');
    expect(transportAllowlistProblem('https://user:pass@api.resend.com/emails', MAIL_TRANSPORT_ALLOWLIST)).toBe('credentials_in_url');
    expect(transportAllowlistProblem('https://api.resend.com:8443/emails', MAIL_TRANSPORT_ALLOWLIST)).toBe('port_not_allowed');
    expect(transportAllowlistProblem('https://127.0.0.1/emails', MAIL_TRANSPORT_ALLOWLIST)).toBe('host_not_allowlisted');
  });
});

describe('package 7 repair gaps', () => {
  const cfg = { provider: 'resend' as const, apiKey: 'k', fromAddress: 'a@example.com', timeoutMs: 1000 };
  it('fingerprint changes when the API key rotates or the from name changes', () => {
    const base = { provider: 'resend' as const, fromAddress: 'a@example.com', secretSealed: true };
    const fp1 = mailProviderFingerprint({ ...base, secretHash: mailSecretHash('key-1') });
    const fp2 = mailProviderFingerprint({ ...base, secretHash: mailSecretHash('key-2') });
    const fp3 = mailProviderFingerprint({ ...base, fromName: 'Ops', secretHash: mailSecretHash('key-1') });
    expect(fp1).not.toBe(fp2);
    expect(fp1).not.toBe(fp3);
    expect(fp1).not.toContain('key-1');
  });
  it('custom field mapping renames outcomes but never unsuppresses a hard signal', () => {
    const [bounce] = parseMailDeliveryEvents('resend', {
      type: 'email.bounced', created_at: '2026-12-27T00:00:00Z',
      data: { email_id: 'm9', to: ['x@example.com'] } });
    const [mapped] = applyMailFieldMapping([bounce!], { hard_bounce: 'recorded' });
    expect(mapped).toMatchObject({ suppress: true, localOutcome: 'bounced', conflict: true });
    const [ok] = parseMailDeliveryEvents('sendgrid', [
      { event: 'delivered', sg_message_id: 's9', sg_event_id: 'e9', email: 'y@example.com', timestamp: 5 }]);
    const [renamed] = applyMailFieldMapping([ok!], { delivered: 'confirmed' });
    expect(renamed).toMatchObject({ localOutcome: 'confirmed', conflict: false });
  });
  it('send carries idempotency per provider and reads the SendGrid message id header', async () => {
    const r = buildEmailApiRequest(cfg, { to: 'b@example.com', subject: 's', text: 't', idempotencyKey: 'mail-1' });
    expect(r.headers['idempotency-key']).toBe('mail-1');
    const sg = buildEmailApiRequest({ ...cfg, provider: 'sendgrid' },
      { to: 'b@example.com', subject: 's', text: 't', idempotencyKey: 'mail-1' });
    expect(sg.body).toContain('idempotency_key');
    const mg = buildEmailApiRequest({ ...cfg, provider: 'mailgun', domain: 'mg.example.com' },
      { to: 'b@example.com', subject: 's', text: 't', idempotencyKey: 'mail-1' });
    expect(mg.body).toContain('v%3Aidempotency_key=mail-1');
    const sent = await emailApiSend({ ...cfg, provider: 'sendgrid' },
      { to: 'b@example.com', subject: 's', text: 't' },
      async () => ({ status: 202, text: async () => '', headers: { 'x-message-id': 'sg-123' } }));
    expect(sent.messageId).toBe('sg-123');
  });
  it('native list requests paginate per provider protocol', () => {
    expect(buildEmailApiListRequest(cfg, { limit: 10, cursor: 'dom1' }).url)
      .toBe('https://api.resend.com/domains?limit=10&after=dom1');
    expect(buildEmailApiListRequest({ ...cfg, provider: 'sendgrid' }, { limit: 10, cursor: '20' }).url)
      .toContain('/v3/suppression/bounces?limit=10&offset=20');
    expect(buildEmailApiListRequest({ ...cfg, provider: 'mailgun', apiHost: 'api.eu.mailgun.net' },
      { limit: 10, cursor: '20' }).url).toBe('https://api.eu.mailgun.net/v3/domains?limit=10&skip=20');
  });
  it('408 and 429 are retryable, other 4xx permanent (retry/back-off/dead-letter door)', async () => {
    for (const [status, permanent] of [[408, false], [429, false], [500, false], [422, true]] as const) {
      await expect(emailApiSend(cfg, { to: 'b@example.com', subject: 's', text: 't' },
        async () => ({ status, text: async () => '' })))
        .rejects.toMatchObject({ permanent });
    }
  });
});
