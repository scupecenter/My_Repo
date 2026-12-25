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
    expect(JSON.parse(resend.body).from).toContain('no-reply@example.com');
    const sendgrid = mailApiSendCall(cfg('sendgrid'), msg);
    expect(sendgrid.path).toBe('/v3/mail/send');
    expect(JSON.parse(sendgrid.body).personalizations[0].to[0].email).toBe('user@example.com');
    const mailgun = mailApiSendCall(cfg('mailgun'), msg);
    expect(mailgun.path).toBe('/v3/mg.example.com/messages');
    expect(mailgun.headers.authorization).toMatch(/^Basic /);
    expect(mailgun.body).toContain('subject=Hi');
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
