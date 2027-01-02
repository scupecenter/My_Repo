import { afterEach, describe, expect, it, vi } from 'vitest';
import { configureHostAllowlists } from '../src/common/host-allowlist';
import { mailProviderFor, type MailboxAccountShape } from '../src/mailbox/providers';

/**
 * Provider adapters at their transport seams: Graph through a stubbed fetch,
 * EWS through a fake https.request, IMAP/SMTP through fake tls/net sockets
 * speaking the real protocol lines. No network, no database.
 */
const mail = vi.hoisted(() => ({
  httpsStatus: 200,
  httpsBody: '',
  httpsError: null as Error | null,
  httpsTimeout: false,
  httpsRequests: [] as { opts: Record<string, unknown>; body: string }[],
  imapExists: 3,
  imapLoginOk: true,
  imapWrites: [] as string[],
  smtpReplies: [] as string[],
  smtpWrites: [] as string[],
}));

vi.mock('node:dns/promises', () => ({
  lookup: async (host: string) => (host === 'localhost'
    ? [{ address: '127.0.0.1', family: 4 }]
    : [{ address: '93.184.216.34', family: 4 }]),
}));

vi.mock('node:https', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:https')>();
  const { EventEmitter } = await import('node:events');
  return {
    ...actual,
    request: (opts: Record<string, unknown>, cb: (res: unknown) => void) => {
      const req = new EventEmitter() as InstanceType<typeof EventEmitter> & {
        end: (body: string) => void; destroy: (e: Error) => void;
      };
      req.destroy = (e: Error) => req.emit('error', e);
      req.end = (body: string) => {
        mail.httpsRequests.push({ opts, body });
        setImmediate(() => {
          if (mail.httpsTimeout) return req.emit('timeout');
          if (mail.httpsError) return req.emit('error', mail.httpsError);
          const res = new EventEmitter() as InstanceType<typeof EventEmitter> & { statusCode: number };
          res.statusCode = mail.httpsStatus;
          cb(res);
          res.emit('data', Buffer.from(mail.httpsBody, 'utf8'));
          res.emit('end');
        });
      };
      return req;
    },
  };
});

function fakeSocketFactory() {
  return async () => {
    const { EventEmitter } = await import('node:events');
    class FakeSocket extends EventEmitter {
      constructor(private readonly kind: 'imap' | 'smtp') {
        super();
        if (kind === 'imap') {
          setImmediate(() => this.emit('data', Buffer.from('* OK IMAP ready\r\n')));
        } else {
          setImmediate(() => {
            this.emit('connect');
            this.emit('secureConnect');
            this.reply();
          });
        }
      }
      private reply(): void {
        const next = mail.smtpReplies.shift();
        if (next) setImmediate(() => this.emit('data', Buffer.from(`${next}\r\n`)));
      }
      write(data: string): boolean {
        if (this.kind === 'smtp') {
          mail.smtpWrites.push(data);
          this.reply();
          return true;
        }
        mail.imapWrites.push(data);
        const tag = data.split(' ')[0]!;
        const cmd = data.slice(tag.length + 1).trim();
        setImmediate(() => {
          if (cmd.startsWith('LOGIN')) {
            this.emit('data', Buffer.from(mail.imapLoginOk
              ? `${tag} OK LOGIN completed\r\n`
              : `${tag} NO bad credentials\r\n`));
          } else if (cmd.startsWith('SELECT')) {
            this.emit('data', Buffer.from(
              `* ${mail.imapExists} EXISTS\r\n${tag} OK SELECT completed\r\n`));
          } else if (cmd.startsWith('FETCH')) {
            this.emit('data', Buffer.from(
              '* 2 FETCH (FLAGS (\\Seen) ENVELOPE ("Fri, 1 Jan 2027 10:00:00 +0000" "Subject two" '
              + '"from@example.test" "to@example.test" NIL) BODY[TEXT]<0> {20}\r\nHello <b>world</b> again)\r\n'
              + '* 3 FETCH (FLAGS () ENVELOPE ("Fri, 1 Jan 2027 11:00:00 +0000" "Subject three" '
              + '"a@example.test" NIL "cc@example.test") BODY[TEXT]<0> {5}\r\nThird)\r\n'
              + `${tag} OK FETCH completed\r\n`));
          } else {
            this.emit('data', Buffer.from(`${tag} OK done\r\n`));
          }
        });
        return true;
      }
      end(): void { this.removeAllListeners(); }
      destroy(e?: Error): void { if (e) this.emit('error', e); }
    }
    return FakeSocket;
  };
}

vi.mock('node:tls', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:tls')>();
  const FakeSocket = await fakeSocketFactory()();
  const connect = (opts: { port?: number; socket?: unknown }, cb?: () => void) => {
    // IMAP dials 993/995; SMTP implicit TLS dials 465 and STARTTLS wraps a socket.
    const kind = opts.socket || opts.port === 465 ? 'smtp' : 'imap';
    const sock = new FakeSocket(kind as 'imap' | 'smtp');
    if (cb) setImmediate(cb);
    return sock;
  };
  return { ...actual, connect, default: { ...actual, connect } };
});

vi.mock('node:net', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:net')>();
  const FakeSocket = await fakeSocketFactory()();
  const connect = () => new FakeSocket('smtp');
  return { ...actual, connect, default: { ...actual, connect } };
});

const acc = (provider: string, config: Record<string, unknown>): MailboxAccountShape => ({
  id: 'mb-1', provider, email_address: 'owner@example.test', config,
});

afterEach(() => {
  vi.unstubAllGlobals();
  configureHostAllowlists({ mailHostAllowlist: [] });
  mail.httpsStatus = 200;
  mail.httpsBody = '';
  mail.httpsError = null;
  mail.httpsTimeout = false;
  mail.httpsRequests.length = 0;
  mail.imapExists = 3;
  mail.imapLoginOk = true;
  mail.imapWrites.length = 0;
  mail.smtpReplies = [];
  mail.smtpWrites.length = 0;
});

describe('Graph provider (unit, stubbed fetch)', () => {
  function stubFetch(handler: (url: string, init: RequestInit) => Response) {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return handler(url, init);
    });
    return calls;
  }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  it('exchanges the refresh token once, checks, fetches delta messages and sends', async () => {
    const calls = stubFetch((url) => {
      if (url.includes('login.microsoftonline.com')) return json({ access_token: 'at-1' });
      if (url.includes('mailboxSettings')) return json({ timeZone: 'UTC' });
      if (url.includes('/sendMail')) return new Response('', { status: 202 });
      return json({
        value: [
          {
            id: 'm1', subject: 'Hello', from: { emailAddress: { address: 'a@example.test' } },
            toRecipients: [{ emailAddress: { address: 'b@example.test' } }, {}],
            ccRecipients: [{ emailAddress: { address: 'c@example.test' } }],
            bodyPreview: 'preview', body: { contentType: 'html', content: '<p>hi</p>' },
            receivedDateTime: '2027-01-01T10:00:00Z', isRead: true, hasAttachments: true,
          },
          { id: 'm2', body: { contentType: 'text', content: 'plain' } },
          {},
        ],
        '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=abc',
      });
    });
    const p = mailProviderFor(acc('graph', { tenant_id: 'tenant-1', client_id: 'client-1' }), 'refresh-secret');
    await p.check();
    const fetched = await p.fetch(null, 500);
    expect(fetched.cursor).toBe('/me/mailFolders/inbox/messages/delta?$deltatoken=abc');
    expect(fetched.messages[0]).toMatchObject({
      id: 'm1', subject: 'Hello', from: 'a@example.test', to: ['b@example.test'],
      cc: ['c@example.test'], body_html: '<p>hi</p>', body_text: '', is_read: true, has_attachments: true,
    });
    expect(fetched.messages[1]).toMatchObject({ id: 'm2', body_text: 'plain', body_html: null });
    expect(fetched.messages[2]).toMatchObject({ id: '', subject: '', from: '' });
    await expect(p.send('b@example.test', 'Subject', 'Body')).resolves.toBe('queued by graph');
    // One token exchange for the whole session; the delta top is capped at 50.
    expect(calls.filter((c) => c.url.includes('login.microsoftonline.com'))).toHaveLength(1);
    expect(calls.some((c) => c.url.includes('$top=50'))).toBe(true);
    const send = calls.find((c) => c.url.includes('/sendMail'));
    expect(JSON.parse(String(send?.init.body))).toMatchObject({
      message: { subject: 'Subject', toRecipients: [{ emailAddress: { address: 'b@example.test' } }] },
      saveToSentItems: true,
    });
  });

  it('follows a nextLink cursor and refuses a foreign cursor', async () => {
    stubFetch((url) => (url.includes('login.microsoftonline.com')
      ? json({ access_token: 'at-1' })
      : json({ value: [], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/messages?$skiptoken=x' })));
    const p = mailProviderFor(acc('graph', { tenant_id: 't', client_id: 'c' }), 'secret');
    await expect(p.fetch('/me/messages?$skiptoken=y', 10))
      .resolves.toEqual({ messages: [], cursor: '/me/messages?$skiptoken=x' });
    await expect(p.fetch('https://evil.example.test/me', 10)).rejects.toThrow(/cursor is not allowed/);
  });

  it('missing config, a tokenless answer and an HTTP error all refuse plainly', async () => {
    stubFetch(() => json({}));
    await expect(mailProviderFor(acc('graph', {}), 's').check()).rejects.toThrow(/missing tenant_id/);
    await expect(mailProviderFor(acc('graph', { tenant_id: 't' }), 's').check()).rejects.toThrow(/missing client_id/);
    await expect(mailProviderFor(acc('graph', { tenant_id: 't', client_id: 'c' }), 's').check())
      .rejects.toThrow(/no access token/);
    stubFetch(() => new Response('denied', { status: 403 }));
    await expect(mailProviderFor(acc('graph', { tenant_id: 't', client_id: 'c' }), 's').check())
      .rejects.toThrow(/HTTP 403/);
  });
});

describe('EWS provider (unit, fake https)', () => {
  const ewsAcc = (config: Record<string, unknown> = {}) => acc('ews', {
    ews_url: 'https://93.184.216.34/EWS/Exchange.asmx', username: 'owner', ...config,
  });

  it('checks, parses FindItem messages and sends with XML escaping', async () => {
    mail.httpsBody = '<soap:Envelope><soap:Body><m:FindItemResponse><m:ResponseMessages>'
      + '<m:FindItemResponseMessage><m:ResponseCode>NoError</m:ResponseCode><m:RootFolder><t:Items>'
      + '<t:Message><t:ItemId Id="item-1"/><t:Subject>Quarterly &amp; report</t:Subject>'
      + '<t:DateTimeReceived>2027-01-01T10:00:00Z</t:DateTimeReceived>'
      + '<t:From><t:Mailbox><t:EmailAddress>from@example.test</t:EmailAddress></t:Mailbox></t:From>'
      + '<t:ToRecipients><t:Mailbox><t:EmailAddress>to@example.test</t:EmailAddress></t:Mailbox></t:ToRecipients>'
      + '<t:CcRecipients></t:CcRecipients><t:IsRead>true</t:IsRead><t:HasAttachments>false</t:HasAttachments>'
      + '<t:Preview>preview text</t:Preview><t:TextBody>body text</t:TextBody></t:Message>'
      + '</t:Items></m:RootFolder></m:FindItemResponseMessage></m:ResponseMessages></m:FindItemResponse>'
      + '</soap:Body></soap:Envelope>';
    const p = mailProviderFor(ewsAcc(), 'ews-secret');
    await p.check();
    const fetched = await p.fetch(null, 5);
    expect(fetched.cursor).toBeNull();
    expect(fetched.messages).toEqual([expect.objectContaining({
      id: 'item-1', from: 'from@example.test', to: ['to@example.test'], cc: [],
      snippet: 'preview text', body_text: 'body text', is_read: true, has_attachments: false,
      received_at: '2027-01-01T10:00:00Z',
    })]);
    await expect(p.send('to@example.test', 'A <B> & C', 'line <one>')).resolves.toBe('sent by ews');
    const sendBody = mail.httpsRequests.at(-1)?.body ?? '';
    expect(sendBody).toContain('A &lt;B&gt; &amp; C');
    expect(sendBody).toContain('line &lt;one&gt;');
    const auth = (mail.httpsRequests[0]?.opts.headers as Record<string, string>).Authorization ?? '';
    expect(Buffer.from(auth.replace('Basic ', ''), 'base64').toString()).toBe('owner:ews-secret');
  });

  it('refuses non-https, credentialed, wrong-port and private-host URLs before connecting', async () => {
    await expect(mailProviderFor(ewsAcc({ ews_url: 'http://93.184.216.34/ews' }), 's').check())
      .rejects.toThrow(/must be https/);
    await expect(mailProviderFor(ewsAcc({ ews_url: 'https://user:pass@93.184.216.34/ews' }), 's').check())
      .rejects.toThrow(/without credentials/);
    await expect(mailProviderFor(ewsAcc({ ews_url: 'https://93.184.216.34:8443/ews' }), 's').check())
      .rejects.toThrow(/port is 443/);
    await expect(mailProviderFor(ewsAcc({ ews_url: 'https://127.0.0.1/ews' }), 's').check())
      .rejects.toThrow(/not allowed/);
    await expect(mailProviderFor(acc('ews', {}), 's').check()).rejects.toThrow(/missing ews_url/);
    expect(mail.httpsRequests).toHaveLength(0);
  });

  it('an allowlisted on-prem host may use its own port', async () => {
    configureHostAllowlists({ mailHostAllowlist: ['mail.example.test'] });
    mail.httpsBody = '<m:ResponseCode>NoError</m:ResponseCode>';
    await mailProviderFor(ewsAcc({ ews_url: 'https://mail.example.test:8443/EWS/Exchange.asmx' }), 's').check();
    expect(mail.httpsRequests[0]?.opts.port).toBe(8443);
  });

  it('HTTP errors, SOAP errors, timeouts and transport errors surface as one-line reasons', async () => {
    mail.httpsStatus = 401;
    mail.httpsBody = 'unauthorized';
    await expect(mailProviderFor(ewsAcc(), 's').check()).rejects.toThrow(/HTTP 401/);
    mail.httpsStatus = 200;
    mail.httpsBody = '<m:ResponseCode>ErrorAccessDenied</m:ResponseCode><m:MessageText>Access is denied</m:MessageText>';
    await expect(mailProviderFor(ewsAcc(), 's').check()).rejects.toThrow(/ews: Access is denied/);
    mail.httpsBody = '<m:ResponseCode>ErrorInternal</m:ResponseCode>';
    await expect(mailProviderFor(ewsAcc(), 's').check()).rejects.toThrow(/server refused/);
    mail.httpsTimeout = true;
    await expect(mailProviderFor(ewsAcc(), 's').check()).rejects.toThrow(/timed out/);
    mail.httpsTimeout = false;
    mail.httpsError = new Error('socket reset');
    await expect(mailProviderFor(ewsAcc(), 's').check()).rejects.toThrow('socket reset');
  });
});

describe('IMAP provider (unit, fake tls socket)', () => {
  const imapAcc = (config: Record<string, unknown> = {}) => acc('imap', {
    host: 'mail.example.test', port: 993, username: 'owner', ...config,
  });

  it('logs in, selects and parses FETCH envelopes and bodies', async () => {
    const p = mailProviderFor(imapAcc(), 'imap-secret');
    await p.check();
    const fetched = await p.fetch(null, 2);
    expect(mail.imapWrites.some((w) => w.includes('LOGIN "owner" "imap-secret"'))).toBe(true);
    expect(mail.imapWrites.some((w) => w.includes('FETCH 2:3'))).toBe(true);
    expect(fetched.messages).toHaveLength(2);
    expect(fetched.messages[0]).toMatchObject({
      subject: 'Subject two', from: 'from@example.test',
      to: ['to@example.test'], cc: [], is_read: true, has_attachments: false,
    });
    expect(fetched.messages[0]?.snippet).toContain('Hello world again');
    expect(fetched.messages[1]).toMatchObject({
      subject: 'Subject three', to: [], cc: ['cc@example.test'], is_read: false,
    });
  });

  it('an empty inbox fetches nothing; a refused login and bad config refuse plainly', async () => {
    mail.imapExists = 0;
    await expect(mailProviderFor(imapAcc(), 's').fetch(null, 10))
      .resolves.toEqual({ messages: [], cursor: null });
    mail.imapLoginOk = false;
    await expect(mailProviderFor(imapAcc(), 's').check()).rejects.toThrow(/bad credentials/);
    await expect(mailProviderFor(imapAcc({ port: 143 }), 's').check()).rejects.toThrow(/port is 993 or 995/);
    await expect(mailProviderFor(acc('imap', { username: 'owner' }), 's').check())
      .rejects.toThrow(/missing host/);
    await expect(mailProviderFor(imapAcc({ host: '127.0.0.1' }), 's').check()).rejects.toThrow(/not allowed/);
    await expect(mailProviderFor(imapAcc({ host: 'localhost' }), 's').check()).rejects.toThrow(/not allowed/);
  });
});

describe('SMTP send through the IMAP account (unit, fake sockets)', () => {
  const smtpAcc = (config: Record<string, unknown> = {}) => acc('imap', {
    host: 'mail.example.test', username: 'owner',
    smtp_host: 'mail.example.test', smtp_port: 587, smtp_tls: 'starttls', ...config,
  });
  const okReplies = [
    '220 mail ready', '250-Hello\r\n250 AUTH LOGIN', '220 go ahead', '250 Hello again',
    '334 VXNlcm5hbWU6', '334 UGFzc3dvcmQ6', '235 authenticated', '250 sender ok',
    '250 recipient ok', '354 end with dot', '250 queued', '221 bye',
  ];

  it('STARTTLS flow authenticates, dot-escapes the body and strips header newlines', async () => {
    mail.smtpReplies = [...okReplies];
    const p = mailProviderFor(smtpAcc(), 'smtp-secret');
    await expect(p.send('to@example.test', 'Hi\r\nBcc: evil@example.test', 'first\r\n.hidden line'))
      .resolves.toBe('sent by smtp');
    const written = mail.smtpWrites.join('');
    expect(written).toContain('EHLO pmis-mailbox');
    expect(written).toContain('STARTTLS');
    expect(written).toContain(Buffer.from('owner').toString('base64'));
    expect(written).toContain(Buffer.from('smtp-secret').toString('base64'));
    expect(written).toContain('MAIL FROM:<owner@example.test>');
    expect(written).toContain('Subject: Hi Bcc: evil@example.test');
    expect(written).not.toContain('\r\nBcc:');
    expect(written).toContain('\r\n..hidden line\r\n.\r\n');
    expect(written).toContain('QUIT');
  });

  it('implicit TLS on 465 and a separate SMTP secret are honoured', async () => {
    mail.smtpReplies = [
      '220 ready', '250 Hello', '334 user', '334 pass', '235 ok',
      '250 sender', '251 recipient', '354 data', '250 queued', '221 bye',
    ];
    const p = mailProviderFor(
      smtpAcc({ smtp_port: 465, smtp_tls: 'tls', smtp_username: 'relay-user' }),
      'imap-secret', 'relay-secret');
    await expect(p.send('to@example.test', 'S', 'B')).resolves.toBe('sent by smtp');
    const written = mail.smtpWrites.join('');
    expect(written).not.toContain('STARTTLS');
    expect(written).toContain(Buffer.from('relay-user').toString('base64'));
    expect(written).toContain(Buffer.from('relay-secret').toString('base64'));
  });

  it('plain SMTP needs an allowlisted host; bad mode/port/missing host refuse before connecting', async () => {
    await expect(mailProviderFor(smtpAcc({ smtp_tls: 'none', smtp_port: 25 }), 's')
      .send('to@example.test', 'S', 'B')).rejects.toThrow(/allowlisted/);
    configureHostAllowlists({ mailHostAllowlist: ['mail.example.test'] });
    mail.smtpReplies = [
      '220 ready', '250 Hello', '334 user', '334 pass', '235 ok',
      '250 sender', '250 recipient', '354 data', '250 queued', '221 bye',
    ];
    await expect(mailProviderFor(smtpAcc({ smtp_tls: 'none', smtp_port: 25 }), 's')
      .send('to@example.test', 'S', 'B')).resolves.toBe('sent by smtp');
    await expect(mailProviderFor(smtpAcc({ smtp_tls: 'bogus' }), 's')
      .send('to@example.test', 'S', 'B')).rejects.toThrow(/smtp_tls is/);
    await expect(mailProviderFor(smtpAcc({ smtp_port: 2525 }), 's')
      .send('to@example.test', 'S', 'B')).rejects.toThrow(/smtp_port is/);
    await expect(mailProviderFor(acc('imap', { host: 'mail.example.test', username: 'owner' }), 's')
      .send('to@example.test', 'S', 'B')).rejects.toThrow(/SMTP relay/);
  });

  it('a refused greeting or authentication fails with the server reply', async () => {
    mail.smtpReplies = ['554 no service'];
    await expect(mailProviderFor(smtpAcc(), 's').send('to@example.test', 'S', 'B'))
      .rejects.toThrow(/smtp greeting: 554/);
    mail.smtpReplies = [
      '220 ready', '250 Hello', '220 go', '250 Hello', '334 user', '334 pass', '535 bad auth',
    ];
    await expect(mailProviderFor(smtpAcc(), 's').send('to@example.test', 'S', 'B'))
      .rejects.toThrow(/smtp auth password: 535/);
  });
});

describe('mailProviderFor', () => {
  it('refuses an unknown provider', () => {
    expect(() => mailProviderFor(acc('pop3', {}), 's')).toThrow(/unknown provider pop3/);
  });
});
