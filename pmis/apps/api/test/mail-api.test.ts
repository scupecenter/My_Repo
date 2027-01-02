import { describe, expect, it } from 'vitest';
import { mailApiHostProblem, mailApiProbeCall, mailApiSendCall, type MailApiConfig } from '../src/mail/mail-api';

const cfg = (provider: MailApiConfig['provider']): MailApiConfig => ({
  provider, apiKey: 'key-1', fromAddress: 'no-reply@example.com', fromName: 'Sham',
  domain: 'mg.example.com', apiBase: '', timeoutMs: 5000,
});
const msg = { to: 'user@example.com', subject: 'Hi', text: 'Body' };

describe('mail API providers (item 24)', () => {
  it('builds each provider send call at its own door', () => {
    const resend = mailApiSendCall(cfg('resend'), msg);
    expect(resend.base).toBe('https://api.resend.com');
    expect(resend.path).toBe('/emails');
    expect(JSON.parse(String(resend.body)).from).toContain('no-reply@example.com');
    const sendgrid = mailApiSendCall(cfg('sendgrid'), msg);
    expect(sendgrid.path).toBe('/v3/mail/send');
    expect(JSON.parse(String(sendgrid.body)).personalizations[0].to[0].email).toBe('user@example.com');
    const mailgun = mailApiSendCall(cfg('mailgun'), msg);
    expect(mailgun.path).toBe('/v3/mg.example.com/messages');
    expect(mailgun.headers.authorization).toMatch(/^Basic /);
    expect(mailgun.body).toContain('subject=Hi');
  });
  it('carries real attachments on every provider, bytes intact', () => {
    const withAtt = { ...msg, attachments: [{ name: 'shot.txt', contentType: 'text/plain', contentBase64: Buffer.from('file-bytes').toString('base64') }] };
    const resend = JSON.parse(String(mailApiSendCall(cfg('resend'), withAtt).body));
    expect(resend.attachments).toEqual([{ filename: 'shot.txt', content: withAtt.attachments[0]!.contentBase64 }]);
    const sendgrid = JSON.parse(String(mailApiSendCall(cfg('sendgrid'), withAtt).body));
    expect(sendgrid.attachments).toEqual([{ content: withAtt.attachments[0]!.contentBase64, filename: 'shot.txt', type: 'text/plain', disposition: 'attachment' }]);
    const mailgun = mailApiSendCall(cfg('mailgun'), withAtt);
    expect(mailgun.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(Buffer.isBuffer(mailgun.body)).toBe(true);
    expect((mailgun.body as Buffer).includes(Buffer.from('file-bytes'))).toBe(true);
    expect((mailgun.body as Buffer).toString('utf8')).toContain('filename="shot.txt"');
    expect(() => mailApiSendCall(cfg('resend'), { ...msg, attachments: [{ name: 'a\r\nBcc: x', contentType: 'text/plain', contentBase64: 'eA==' }] })).toThrow(/line break/);
  });
  it('probes keys without sending and refuses foreign hosts', () => {
    expect(mailApiProbeCall(cfg('resend')).path).toBe('/domains');
    expect(mailApiProbeCall(cfg('sendgrid')).path).toBe('/v3/scopes');
    expect(mailApiProbeCall(cfg('mailgun')).path).toBe('/v3/domains/mg.example.com');
    expect(mailApiHostProblem({ ...cfg('resend'), apiBase: 'https://evil.example.com' }))
      .toMatch(/only sent to/);
    expect(mailApiHostProblem({ ...cfg('mailgun'), domain: '' })).toMatch(/sending domain/);
    expect(mailApiHostProblem(cfg('sendgrid'))).toBeNull();
  });
});
