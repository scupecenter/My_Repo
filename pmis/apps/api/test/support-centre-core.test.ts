import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { assertAttachmentContent, assertWebhookUrl, containsEicar, redactDiagnostics, redactText, sniffAttachment, validateAttachment, webhookSignature } from '../src/settings/support-centre-core';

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
});
