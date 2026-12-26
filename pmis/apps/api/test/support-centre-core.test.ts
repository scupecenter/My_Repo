import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { assertAttachmentContent, assertBreakGlassRights, assertWebhookUrl, attachmentScanState, containsEicar, redactDiagnostics, redactText, sniffAttachment, ticketDeliveryPayload, ticketEmailDedupKey, ticketMailAttachments, validateAttachment, webhookSignature } from '../src/settings/support-centre-core';

describe('support centre core (9704)', () => {
  it('acceptance: diagnostics are secret-redacted, including nested and extra patterns', () => {
    const out = redactDiagnostics({
      path: '/sites', password: 'hunter2', nested: { api_key: 'sk-live-123', note: 'Bearer abcdefghijklmnopqrstuvwxyz' },
      db: 'postgres://user:pass@db.internal:5432/sham', contact: 'admin@example.com', host: '10.0.0.5',
      custom: 'ticket-code XYZ-999',
    }, ['XYZ-\\d+']) as Record<string, unknown>;
    const text = JSON.stringify(out);
    for (const secret of ['hunter2', 'sk-live-123', 'abcdefghijklmnopqrstuvwxyz', 'pass@db', 'admin@example.com', '10.0.0.5', 'XYZ-999']) {
      expect(text).not.toContain(secret);
    }
    expect(out.path).toBe('/sites');
    expect(redactText('token=abc123 secret: xyz')).not.toContain('abc123');
  });
  it('negative: diagnostics redact phone numbers and long hex, keeping dates/versions', () => {
    const out = redactText('call +218 91 234 5678 or 091 234 5678, key ' + 'a'.repeat(64) + ', on 2026-12-25 version 1.2.3');
    expect(out).not.toContain('234 5678');
    expect(out).not.toContain('a'.repeat(64));
    expect(out).toContain('[redacted phone]');
    expect(out).toContain('[redacted hex]');
    expect(out).toContain('2026-12-25');
    expect(out).toContain('1.2.3');
  });
  it('attachments are type/extension/size checked', () => {
    expect(() => validateAttachment('shot.png', 'image/png', 1024, 10)).not.toThrow();
    expect(() => validateAttachment('evil.exe', 'application/x-msdownload', 1024, 10)).toThrow(/not allowed/);
    expect(() => validateAttachment('shot.png', 'application/pdf', 1024, 10)).toThrow(/does not match/);
    expect(() => validateAttachment('big.pdf', 'application/pdf', 11 * 1024 * 1024, 10)).toThrow(/exceeds/);
    expect(() => validateAttachment('../x.png', 'image/png', 10, 10)).toThrow(/plain file name/);
  });
  it('webhook signature is HMAC-SHA256 and the URL guard refuses private/http targets', () => {
    const body = '{"event":"support.ticket"}';
    expect(webhookSignature('s3cret', body)).toBe(`sha256=${createHmac('sha256', 's3cret').update(body).digest('hex')}`);
    expect(assertWebhookUrl('https://support.example.com/hook').hostname).toBe('support.example.com');
    expect(() => assertWebhookUrl('http://support.example.com/hook')).toThrow(/https/);
    expect(() => assertWebhookUrl('https://127.0.0.1/hook')).toThrow(/private/);
    expect(() => assertWebhookUrl('https://192.168.1.5/hook')).toThrow(/private/);
  });
  it('attachments are magic-byte checked and EICAR is always refused', () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest')]);
    expect(sniffAttachment(png)).toBe('png');
    expect(() => assertAttachmentContent('image/png', png)).not.toThrow();
    expect(() => assertAttachmentContent('image/png', Buffer.from('%PDF-1.7 fake'))).toThrow(/magic-byte/);
    expect(() => assertAttachmentContent('application/json', Buffer.from('not json'))).toThrow(/JSON/);
    expect(containsEicar(Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'))).toBe(true);
    expect(containsEicar(png)).toBe(false);
  });
  it('negative: attachment scan is fail-closed; unscanned/infected never stored', () => {
  expect(attachmentScanState('clamd', { infected: false })).toBe('clean');
  expect(() => attachmentScanState('off', { infected: false })).toThrow(/no scanner is configured/);
  expect(() => attachmentScanState('clamd', null)).toThrow(/fail closed/);
  expect(() => attachmentScanState('clamd', { infected: true })).toThrow(/failed the virus scan/);
  });
  it('negative: break-glass rights outside the allowlist (or empty allowlist) refuse', () => {
  expect(() => assertBreakGlassRights(['templates.edit'], ['templates.edit'])).not.toThrow();
  expect(() => assertBreakGlassRights(['admin.all'], ['templates.edit'])).toThrow(/allowlist/);
  expect(() => assertBreakGlassRights(['templates.edit'], [])).toThrow(/allowlist/);
  expect(() => assertBreakGlassRights(['templates.edit'], null)).toThrow(/allowlist/);
  });
  it('negative: delivery payload carries attachment bytes and refuses non-clean attachments', () => {
  const clean = { name: 'a.txt', content_type: 'text/plain', size_bytes: 3, sha256: 'x'.repeat(64), scan_state: 'clean', content_base64: 'YWJj' };
  const payload = ticketDeliveryPayload({ ref: 'TKT-2026-0001' }, [clean]) as { ticket: { attachments: typeof clean[] } };
  expect(payload.ticket.attachments[0]!.content_base64).toBe('YWJj');
  expect(() => ticketDeliveryPayload({}, [{ ...clean, scan_state: 'unscanned' }])).toThrow(/not virus-scan clean/);
  expect(() => ticketDeliveryPayload({}, [{ ...clean, content_base64: '' }])).toThrow(/no content/);
  });
  it('email delivery carries attachment bytes; the dedup key is deterministic, never a timestamp', () => {
    const clean = { name: 'a.txt', content_type: 'text/plain', size_bytes: 3, sha256: 'a'.repeat(64), scan_state: 'clean', content_base64: 'YWJj' };
    const other = { ...clean, name: 'b.txt', sha256: 'b'.repeat(64), content_base64: 'ZGVm' };
    expect(ticketMailAttachments([clean])).toEqual([{ name: 'a.txt', contentType: 'text/plain', contentBase64: 'YWJj' }]);
    expect(() => ticketMailAttachments([{ ...clean, scan_state: 'unscanned' }])).toThrow(/not virus-scan clean/);
    expect(() => ticketMailAttachments([{ ...clean, scan_state: 'infected' }])).toThrow(/not virus-scan clean/);
    const key = ticketEmailDedupKey('TKT-2026-0001', [clean]);
    expect(key).toBe(ticketEmailDedupKey('TKT-2026-0001', [clean])); // retry queues one mail
    expect(key).toBe(ticketEmailDedupKey('TKT-2026-0001', [clean])); // order/time independent
    expect(ticketEmailDedupKey('TKT-2026-0001', [other, clean])).toBe(ticketEmailDedupKey('TKT-2026-0001', [clean, other]));
    expect(ticketEmailDedupKey('TKT-2026-0001', [clean, other])).not.toBe(key); // fuller ticket delivers again
    expect(key).not.toMatch(/:\d{10,}$/); // no epoch timestamp tail
  });
});
