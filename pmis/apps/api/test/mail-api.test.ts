import { describe, expect, it } from 'vitest';
import { gmailSendCall, gmailTokenCall, mailApiHostProblem, mailApiProbeCall, mailApiSendCall, outlookSendCall, outlookTokenCall, type MailApiConfig } from '../src/mail/mail-api';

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
  it('builds the Outlook Graph token and sendMail calls at the official hosts only', () => {
    const outlook: MailApiConfig = {
      ...cfg('outlook'), tenantId: '11111111-2222-3333-4444-555555555555',
      clientId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', cloud: 'global',
    };
    const token = outlookTokenCall(outlook);
    expect(token.base).toBe('https://login.microsoftonline.com');
    expect(token.path).toBe('/11111111-2222-3333-4444-555555555555/oauth2/v2.0/token');
    const form = new URLSearchParams(String(token.body));
    expect(form.get('grant_type')).toBe('client_credentials');
    expect(form.get('scope')).toBe('https://graph.microsoft.com/.default');
    expect(form.get('client_id')).toBe(outlook.clientId);
    const send = outlookSendCall(outlook, 'access-token-1', {
      ...msg, attachments: [{ name: 'shot.txt', contentType: 'text/plain', contentBase64: 'ZmlsZQ==' }],
    });
    expect(send.base).toBe('https://graph.microsoft.com');
    expect(send.path).toBe('/v1.0/users/no-reply%40example.com/sendMail');
    expect(send.headers.authorization).toBe('Bearer access-token-1');
    const body = JSON.parse(String(send.body));
    expect(body.saveToSentItems).toBe(true);
    expect(body.message.subject).toBe('Hi');
    expect(body.message.toRecipients).toEqual([{ emailAddress: { address: 'user@example.com' } }]);
    expect(body.message.attachments).toEqual([{
      '@odata.type': '#microsoft.graph.fileAttachment', name: 'shot.txt',
      contentType: 'text/plain', contentBytes: 'ZmlsZQ==',
    }]);
    expect(mailApiHostProblem(outlook)).toBeNull();
    expect(mailApiHostProblem({ ...outlook, tenantId: '' })).toMatch(/tenant/);
    expect(mailApiHostProblem({ ...outlook, clientId: '' })).toMatch(/client/);
    expect(mailApiHostProblem({ ...outlook, apiBase: 'https://evil.example.com' })).toMatch(/only sent to/);
  });
  it('builds the Gmail token and send calls at the official Google hosts only (package 49)', () => {
    const gmail: MailApiConfig = {
      ...cfg('gmail'), clientId: 'client-1.apps.googleusercontent.com',
      gmailRefreshToken: 'refresh-1', gmailClientSecret: 'secret-1',
    };
    const token = gmailTokenCall(gmail);
    expect(token.base).toBe('https://oauth2.googleapis.com');
    expect(token.path).toBe('/token');
    const form = new URLSearchParams(String(token.body));
    expect(form.get('grant_type')).toBe('refresh_token');
    expect(form.get('client_id')).toBe(gmail.clientId);
    const send = gmailSendCall(gmail, 'access-token-1', {
      ...msg, attachments: [{ name: 'shot.txt', contentType: 'text/plain', contentBase64: 'ZmlsZQ==' }],
    });
    expect(send.base).toBe('https://gmail.googleapis.com');
    expect(send.path).toBe('/gmail/v1/users/me/messages/send');
    const raw = Buffer.from(JSON.parse(String(send.body)).raw, 'base64url').toString('utf8');
    expect(raw).toContain('To: user@example.com');
    expect(raw).toContain('filename="shot.txt"');
    expect(raw).not.toContain('refresh-1');
    expect(mailApiHostProblem(gmail)).toBeNull();
    expect(mailApiHostProblem({ ...gmail, clientId: '' })).toMatch(/client id/);
    expect(mailApiHostProblem({ ...gmail, gmailRefreshToken: '' })).toMatch(/sealed/);
    expect(mailApiHostProblem({ ...gmail, apiBase: 'https://evil.example.com' })).toMatch(/only sent to/);
    expect(() => gmailSendCall(gmail, 't', { ...msg, to: 'a@example.com\r\nBcc: x@example.com' })).toThrow(/line break/);
  });
});
