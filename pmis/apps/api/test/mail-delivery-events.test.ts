import { createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  applyMailFieldMapping, mailActivationVerdict, mailProviderDeletePlan,
  mailProviderFingerprint, mailSecretHash, parseMailDeliveryEvents,
  verifyMailDeliverySignature, mailFieldMapping, MAIL_FIELD_MAPPING,
} from '../src/mail/mail-delivery-events';
import { mailApiErrorForStatus, mailApiListCall, mailApiSendCall, type MailApiConfig } from '../src/mail/mail-api';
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
  const cfg: MailApiConfig = { provider: 'resend', apiKey: 'k', fromAddress: 'a@example.com', fromName: '', domain: '', apiBase: '', timeoutMs: 1000 };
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
  it('send carries idempotency and main attachments per provider', () => {
    const att = [{ name: 'report.pdf', contentType: 'application/pdf', contentBase64: Buffer.from('pdf').toString('base64') }];
    const r = mailApiSendCall(cfg, { to: 'b@example.com', subject: 's', text: 't', idempotencyKey: 'mail-1', attachments: att });
    expect(r.headers['idempotency-key']).toBe('mail-1');
    expect(r.body).toContain('report.pdf');
    const sg = mailApiSendCall({ ...cfg, provider: 'sendgrid' },
      { to: 'b@example.com', subject: 's', text: 't', idempotencyKey: 'mail-1', attachments: att });
    expect(sg.body).toContain('idempotency_key');
    expect(sg.body).toContain('report.pdf');
    const mg = mailApiSendCall({ ...cfg, provider: 'mailgun', domain: 'mg.example.com' },
      { to: 'b@example.com', subject: 's', text: 't', idempotencyKey: 'mail-1', attachments: att });
    expect(Buffer.isBuffer(mg.body)).toBe(true);
    expect((mg.body as Buffer).toString('utf8')).toContain('v:idempotency_key');
    expect((mg.body as Buffer).toString('utf8')).toContain('filename="report.pdf"');
  });
  it('native list requests paginate per provider protocol', () => {
    const r = mailApiListCall(cfg, { limit: 10, cursor: 'dom1' });
    expect(`${r.base}${r.path}`).toBe('https://api.resend.com/domains?limit=10&after=dom1');
    expect(mailApiListCall({ ...cfg, provider: 'sendgrid' }, { limit: 10, cursor: '20' }).path)
      .toContain('/v3/suppression/bounces?limit=10&offset=20');
    const mg = mailApiListCall({ ...cfg, provider: 'mailgun', apiBase: 'https://api.eu.mailgun.net' },
      { limit: 10, cursor: '20' });
    expect(`${mg.base}${mg.path}`).toBe('https://api.eu.mailgun.net/v3/domains?limit=10&skip=20');
  });
  it('408 and 429 are retryable, other 4xx permanent (retry/back-off/dead-letter door)', () => {
    for (const [status, permanent] of [[408, false], [429, false], [500, false], [422, true]] as const) {
      expect(mailApiErrorForStatus(cfg, { status, headers: {} }).permanent).toBe(permanent);
    }
    expect(mailApiErrorForStatus(cfg, { status: 429, headers: { 'retry-after': '5' } }).retryAfterMs).toBe(5000);
  });
  it('fingerprint changes with webhook secret or field mapping (every door re-locks)', () => {
    const base = { provider: 'resend' as const, fromAddress: 'a@example.com', secretSealed: true, secretHash: mailSecretHash('k') };
    const fp1 = mailProviderFingerprint(base);
    expect(mailProviderFingerprint({ ...base, webhookSecretHash: mailSecretHash('wh') })).not.toBe(fp1);
    expect(mailProviderFingerprint({ ...base, fieldMapping: { delivered: 'confirmed' } })).not.toBe(fp1);
  });
  it('custom fields carry the idempotency key for the FK link', () => {
    const [sg] = parseMailDeliveryEvents('sendgrid', [
      { event: 'bounce', sg_message_id: 's1', sg_event_id: 'e1', email: 'y@example.com', timestamp: 5, idempotency_key: '00000000-0000-4000-8000-000000000001' }]);
    expect(sg).toMatchObject({ suppress: true, customFields: { idempotency_key: '00000000-0000-4000-8000-000000000001' } });
    const [mg] = parseMailDeliveryEvents('mailgun', {
      'event-data': { event: 'failed', recipient: 'z@example.com', timestamp: 5, id: 'ev1',
        'delivery-status': { severity: 'permanent' }, message: { headers: { 'message-id': 'm1' } },
        'user-variables': { idempotency_key: '00000000-0000-4000-8000-000000000002' } } });
    expect(mg?.customFields.idempotency_key).toBe('00000000-0000-4000-8000-000000000002');
  });
});

import { MAIL_PROVIDER_CATALOG } from "../src/mail/mail-api";
import { readFileSync } from "node:fs";
describe("package 7 audit completion", () => {
  it("central catalogue tab 2, OFF, ar/en, pinned hosts", () => {
    expect(MAIL_PROVIDER_CATALOG.map((e) => e.key)).toEqual(["resend", "sendgrid", "mailgun"]);
    for (const e of MAIL_PROVIDER_CATALOG) {
      expect(e.tab).toBe(2); expect(e.tabKey).toBe("messaging_notifications");
      expect(e.defaultEnabled).toBe(false); expect(e.labelAr.length).toBeGreaterThan(0);
      expect(e.hosts.length).toBeGreaterThan(0); expect(e.fieldMap.length).toBeGreaterThan(0);
    }
  });
  it("migration: settings_registry tab 2, one automation_event_outbox queue, complete delete", () => {
    const sql = readFileSync(new URL("../prisma/migrations/202701021531_mail_audit_completion/migration.sql", import.meta.url), "utf8");
    expect(sql).toContain("settings_registry");
    expect(sql).toContain('"tab": 2');
    expect(sql).toContain("mail_transport");
    expect(sql).toContain("automation_event_outbox");
    expect(sql).toContain("mail_queue_sync");
    expect(sql).toContain("DELETE FROM public.mail_delivery_events");
    expect(sql).not.toContain("process.env");
  });
});
