/**
 * M5 (migration 2200): the provider-agnostic mailbox interface and its adapters. A mailbox row carries `provider`
 * (graph | ews | imap) and the non-secret `config`; the token or password stays in the definer-only secret store and
 * reaches the adapter as plaintext only inside the API process, never through the database.
 *
 *   - graph: Microsoft Graph per-user OAuth (delegated Mail.Read Mail.Send). `config` holds tenant_id and client_id;
 *     the secret is the OAuth refresh token of the owner. Sync uses the delta endpoint so a cursor comes back.
 *   - ews: on-prem Exchange Web Services over HTTPS with basic auth. `config` holds ews_url and username; the secret
 *     is the password. Sync lists the newest inbox items (no subscription: the sync is on demand).
 *   - imap: on-prem IMAP over TLS (node:tls). `config` holds host, port, tls and username; the secret is the password.
 *
 * Every adapter implements the same three calls: check, fetch (returns provider messages and an optional cursor) and
 * send. The service sanitizes and stores through the database doors; the adapters never touch the database.
 */

export interface MailboxAccountShape {
  id: string;
  provider: string;
  email_address: string;
  config: Record<string, unknown>;
}

export interface ProviderMessage {
  id: string;
  folder?: string;
  subject?: string;
  from?: string;
  to?: string[];
  cc?: string[];
  snippet?: string;
  body_text?: string;
  body_html?: string | null;
  received_at?: string;
  is_read?: boolean;
  has_attachments?: boolean;
}

export interface ProviderFetch {
  messages: ProviderMessage[];
  cursor: string | null;
}

export interface MailProvider {
  /** A cheap reachability + credential check (connect). Throws with a one-line reason. */
  check(): Promise<void>;
  fetch(cursor: string | null, limit: number): Promise<ProviderFetch>;
  send(to: string, subject: string, bodyText: string): Promise<string>;
}

const UA = 'pmis-mailbox/1.0';

async function httpJson(url: string, init: RequestInit): Promise<Record<string, unknown>> {
  const res = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), 'User-Agent': UA } });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
  return text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
}

/** graph: exchange the refresh token for an access token, then call the Graph v1.0 endpoints. */
class GraphProvider implements MailProvider {
  private token: string | null = null;
  constructor(private readonly acc: MailboxAccountShape, private readonly secret: string) {}

  private cfg(key: string): string {
    const v = this.acc.config[key];
    if (typeof v !== 'string' || v.trim() === '') throw new Error(`graph config is missing ${key}`);
    return v.trim();
  }

  private async accessToken(): Promise<string> {
    if (this.token) return this.token;
    const tenant = this.cfg('tenant_id');
    const body = new URLSearchParams({
      client_id: this.cfg('client_id'),
      grant_type: 'refresh_token',
      refresh_token: this.secret,
      scope: 'https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Mail.Send offline_access',
    });
    const r = await httpJson(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (typeof r.access_token !== 'string') throw new Error('graph: no access token in the answer');
    this.token = r.access_token;
    return this.token;
  }

  private async api(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
    const t = await this.accessToken();
    return httpJson(`https://graph.microsoft.com/v1.0${path}`, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${t}` } });
  }

  async check(): Promise<void> {
    await this.api('/me/mailboxSettings');
  }

  async fetch(cursor: string | null, limit: number): Promise<ProviderFetch> {
    const top = Math.min(Math.max(limit, 1), 50);
    const path = cursor ?? `/me/mailFolders/inbox/messages/delta?$top=${top}&$select=id,subject,from,toRecipients,ccRecipients,bodyPreview,body,receivedDateTime,isRead,hasAttachments`;
    const r = await this.api(path);
    const items = Array.isArray(r.value) ? (r.value as Record<string, unknown>[]) : [];
    const messages: ProviderMessage[] = items.map((m) => {
      const from = (m.from as { emailAddress?: { address?: string } } | undefined)?.emailAddress?.address ?? '';
      const rcpts = (k: string): string[] =>
        (Array.isArray(m[k]) ? (m[k] as { emailAddress?: { address?: string } }[]) : []).map((x) => x.emailAddress?.address ?? '').filter((x) => x !== '');
      const body = (m.body as { contentType?: string; content?: string } | undefined) ?? {};
      return {
        id: String(m.id ?? ''),
        folder: 'inbox',
        subject: typeof m.subject === 'string' ? m.subject : '',
        from,
        to: rcpts('toRecipients'),
        cc: rcpts('ccRecipients'),
        snippet: typeof m.bodyPreview === 'string' ? m.bodyPreview.slice(0, 500) : '',
        body_text: body.contentType === 'text' ? String(body.content ?? '') : '',
        body_html: body.contentType === 'html' ? String(body.content ?? '') : null,
        received_at: typeof m.receivedDateTime === 'string' ? m.receivedDateTime : undefined,
        is_read: m.isRead === true,
        has_attachments: m.hasAttachments === true,
      };
    });
    const next = typeof r['@odata.deltaLink'] === 'string' ? (r['@odata.deltaLink'] as string).replace('https://graph.microsoft.com/v1.0', '') : null;
    const nextLink = typeof r['@odata.nextLink'] === 'string' ? (r['@odata.nextLink'] as string).replace('https://graph.microsoft.com/v1.0', '') : null;
    return { messages, cursor: next ?? nextLink };
  }

  async send(to: string, subject: string, bodyText: string): Promise<string> {
    await this.api('/me/sendMail', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: { subject, body: { contentType: 'text', content: bodyText }, toRecipients: [{ emailAddress: { address: to } }] },
        saveToSentItems: true,
      }),
    });
    return 'queued by graph';
  }
}

/** ews: the smallest useful Exchange Web Services client (FindItem + SendItem as SOAP over HTTPS, basic auth). */
class EwsProvider implements MailProvider {
  constructor(private readonly acc: MailboxAccountShape, private readonly secret: string) {}

  private cfg(key: string): string {
    const v = this.acc.config[key];
    if (typeof v !== 'string' || v.trim() === '') throw new Error(`ews config is missing ${key}`);
    return v.trim();
  }

  private async soap(action: string, body: string): Promise<string> {
    const url = this.cfg('ews_url');
    const user = this.cfg('username');
    const auth = Buffer.from(`${user}:${this.secret}`).toString('base64');
    const envelope = `<?xml version="1.0" encoding="utf-8"?>` +
      `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages" xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types">` +
      `<soap:Header><t:RequestServerVersion Version="Exchange2013"/></soap:Header><soap:Body>${body}</soap:Body></soap:Envelope>`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', Authorization: `Basic ${auth}`, SOAPAction: action, 'User-Agent': UA },
      body: envelope,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
    if (/<m:ResponseCode>\s*Error/i.test(text)) {
      const m = /<m:MessageText>([^<]*)<\/m:MessageText>/.exec(text);
      throw new Error(`ews: ${m?.[1] ?? 'the server refused the call'}`.slice(0, 300));
    }
    return text;
  }

  async check(): Promise<void> {
    await this.soap('GetFolder', `<m:GetFolder><m:FolderShape><t:BaseShape>IdOnly</t:BaseShape></m:FolderShape><m:FolderIds><t:DistinguishedFolderId Id="inbox"/></m:FolderIds></m:GetFolder>`);
  }

  async fetch(_cursor: string | null, limit: number): Promise<ProviderFetch> {
    const n = Math.min(Math.max(limit, 1), 50);
    const xml = await this.soap(
      'FindItem',
      `<m:FindItem Traversal="Shallow"><m:ItemShape><t:BaseShape>IdOnly</t:BaseShape><t:AdditionalProperties>` +
        `<t:FieldURI FieldURI="item:Subject"/><t:FieldURI FieldURI="item:DateTimeReceived"/><t:FieldURI FieldURI="message:From"/>` +
        `<t:FieldURI FieldURI="message:ToRecipients"/><t:FieldURI FieldURI="message:CcRecipients"/><t:FieldURI FieldURI="item:IsRead"/>` +
        `<t:FieldURI FieldURI="item:HasAttachments"/><t:FieldURI FieldURI="item:Preview"/><t:FieldURI FieldURI="item:TextBody"/></t:AdditionalProperties></m:ItemShape>` +
        `<m:IndexedPageItemView MaxEntriesReturned="${n}" Offset="0" BasePoint="Beginning"/><m:ParentFolderIds><t:DistinguishedFolderId Id="inbox"/></m:ParentFolderIds></m:FindItem>`,
    );
    const messages: ProviderMessage[] = [];
    const re = /<t:Message>([\s\S]*?)<\/t:Message>/g;
    let m: RegExpExecArray | null;
    const tag = (src: string, t: string): string => new RegExp(`<t:${t}[^>]*>([^<]*)</t:${t}>`).exec(src)?.[1] ?? '';
    const mailboxes = (src: string, t: string): string[] => {
      const sec = new RegExp(`<t:${t}>([\\s\\S]*?)</t:${t}>`).exec(src)?.[1] ?? '';
      return [...sec.matchAll(/<t:EmailAddress>([^<]*)<\/t:EmailAddress>/g)].map((x) => x[1] ?? '').filter((x) => x !== '');
    };
    while ((m = re.exec(xml)) !== null) {
      const row = m[1] ?? '';
      messages.push({
        id: tag(row, 'ItemId"') || (new RegExp(`<t:ItemId Id="([^"]*)"`).exec(row)?.[1] ?? ''),
        folder: 'inbox',
        subject: tag(row, 'Subject'),
        from: mailboxes(row, 'From')[0] ?? '',
        to: mailboxes(row, 'ToRecipients'),
        cc: mailboxes(row, 'CcRecipients'),
        snippet: tag(row, 'Preview').slice(0, 500),
        body_text: tag(row, 'TextBody'),
        body_html: null,
        received_at: tag(row, 'DateTimeReceived') || undefined,
        is_read: tag(row, 'IsRead') === 'true',
        has_attachments: tag(row, 'HasAttachments') === 'true',
      });
    }
    return { messages, cursor: null };
  }

  async send(to: string, subject: string, bodyText: string): Promise<string> {
    const esc = (v: string): string => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    await this.soap(
      'CreateItem',
      `<m:CreateItem MessageDisposition="SendAndSaveCopy"><m:SavedItemFolderId><t:DistinguishedFolderId Id="sentitems"/></m:SavedItemFolderId>` +
        `<m:Items><t:Message><t:Subject>${esc(subject)}</t:Subject><t:Body BodyType="Text">${esc(bodyText)}</t:Body>` +
        `<t:ToRecipients><t:Mailbox><t:EmailAddress>${esc(to)}</t:EmailAddress></t:Mailbox></t:ToRecipients></t:Message></m:Items></m:CreateItem>`,
    );
    return 'sent by ews';
  }
}

/** imap: a minimal IMAP4rev1 client over TLS (LOGIN, SELECT, FETCH, APPEND-less send is left to the relay). */
class ImapProvider implements MailProvider {
  constructor(private readonly acc: MailboxAccountShape, private readonly secret: string, private readonly smtpSecret: string | null = null) {}

  private cfg(key: string): string {
    const v = this.acc.config[key];
    if (typeof v !== 'string' || v.trim() === '') throw new Error(`imap config is missing ${key}`);
    return v.trim();
  }

  private async session<T>(fn: (talk: (cmd: string) => Promise<string>) => Promise<T>): Promise<T> {
    const tls = await import('node:tls');
    const host = this.cfg('host');
    const port = Number(this.acc.config.port ?? 993);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('imap config: port is 1-65535');
    const sock = tls.connect({ host, port, servername: host, rejectUnauthorized: this.acc.config.tls !== false });
    let buf = '';
    const waiters: { ok: (v: string) => void; bad: (e: Error) => void; tag: string }[] = [];
    sock.on('data', (d: Buffer) => {
      buf += d.toString('utf8');
      for (let i = waiters.length - 1; i >= 0; i--) {
        const w = waiters[i];
        if (!w) continue;
        const idx = buf.indexOf(`\n${w.tag} `);
        if (idx >= 0 || buf.startsWith(`${w.tag} `)) {
          const chunk = buf;
          buf = '';
          waiters.splice(i, 1);
          const line = chunk.slice(Math.max(idx, 0)).split('\n').find((l) => l.startsWith(`${w.tag} `)) ?? '';
          if (/\sOK(\s|$)/.test(line)) w.ok(chunk);
          else w.bad(new Error(`imap: ${line.slice(0, 200)}`));
        }
      }
    });
    sock.on('error', (e: Error) => {
      for (const w of waiters.splice(0)) w.bad(e);
    });
    let seq = 0;
    const talk = (cmd: string): Promise<string> =>
      new Promise<string>((resolve, reject) => {
        const tag = `A${String(++seq).padStart(3, '0')}`;
        waiters.push({ ok: resolve, bad: reject, tag });
        sock.write(`${tag} ${cmd}\r\n`);
      });
    try {
      await new Promise<void>((resolve, reject) => {
        const onData = (d: Buffer): void => {
          if (d.toString('utf8').includes('OK')) {
            sock.off('data', onData);
            resolve();
          }
        };
        sock.on('data', onData);
        sock.on('error', reject);
      });
      const q = (v: string): string => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
      await talk(`LOGIN ${q(this.cfg('username'))} ${q(this.secret)}`);
      return await fn(talk);
    } finally {
      sock.end();
    }
  }

  async check(): Promise<void> {
    await this.session(async (talk) => {
      await talk('SELECT INBOX');
    });
  }

  async fetch(_cursor: string | null, limit: number): Promise<ProviderFetch> {
    return this.session(async (talk) => {
      const sel = await talk('SELECT INBOX');
      const total = Number(/(\d+)\s+EXISTS/i.exec(sel)?.[1] ?? '0');
      const messages: ProviderMessage[] = [];
      if (total === 0) return { messages, cursor: null };
      const n = Math.min(Math.max(limit, 1), 50);
      const from = Math.max(1, total - n + 1);
      const raw = await talk(`FETCH ${from}:${total} (FLAGS ENVELOPE BODY[TEXT]<0.20000>)`);
      const parts = raw.split(/\n\* \d+ FETCH /).filter((x) => x.trim() !== '');
      for (const p of parts) {
        const env = /ENVELOPE \(([^)]*)\)/i.exec(p)?.[1] ?? '';
        const fields: string[] = [];
        const re = /"((?:[^"\\]|\\.)*)"|NIL/g;
        let mm: RegExpExecArray | null;
        while ((mm = re.exec(env)) !== null) fields.push(mm[1] ?? '');
        const body = /BODY\[TEXT\]<0>\s*\{?\d*\}?\r?\n([\s\S]*)/i.exec(p)?.[1] ?? '';
        const flags = /FLAGS \(([^)]*)\)/i.exec(p)?.[1] ?? '';
        const seq = /^\s*\d+/.exec(p)?.[0] ?? `${total}`;
        messages.push({
          id: `imap:${seq}`,
          folder: 'inbox',
          subject: fields[1] ?? '',
          from: fields[2] ?? '',
          to: (fields[3] ?? '') === '' ? [] : [fields[3] ?? ''],
          cc: (fields[4] ?? '') === '' ? [] : [fields[4] ?? ''],
          snippet: body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500),
          body_text: body.slice(0, 100000),
          body_html: null,
          received_at: fields[0] ? new Date(fields[0]).toISOString() : undefined,
          is_read: flags.includes('\\Seen'),
          has_attachments: false,
        });
      }
      return { messages, cursor: null };
    });
  }

  /** IMAP reads mail; sending goes over SMTP (config smtp_host/smtp_port/smtp_tls; smtp_username and the optional separate SMTP password of the envelope). */
  async send(to: string, subject: string, bodyText: string): Promise<string> {
    const host = typeof this.acc.config.smtp_host === 'string' ? this.acc.config.smtp_host.trim() : '';
    if (host === '') throw new Error('imap: sending needs the SMTP relay of the account (config smtp_host), set it in Settings → Mail');
    const port = Number(this.acc.config.smtp_port ?? 587);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('imap config: smtp_port is 1-65535');
    const mode = typeof this.acc.config.smtp_tls === 'string' ? this.acc.config.smtp_tls : 'starttls';
    if (!['none', 'starttls', 'tls'].includes(mode)) throw new Error('imap config: smtp_tls is none, starttls or tls');
    const user = typeof this.acc.config.smtp_username === 'string' && this.acc.config.smtp_username.trim() !== '' ? this.acc.config.smtp_username.trim() : this.cfg('username');
    const pass = this.smtpSecret ?? this.secret;
    const from = this.acc.email_address;
    const esc = (v: string): string => v.replace(/[\r\n]+/g, ' ').trim();
    const id = `<${Date.now()}.${Math.random().toString(36).slice(2, 10)}@pmis-mailbox>`;
    const data = [
      `From: ${esc(from)}`, `To: ${esc(to)}`, `Subject: ${esc(subject)}`, `Date: ${new Date().toUTCString()}`, `Message-ID: ${id}`,
      'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: 8bit', '', bodyText,
    ].join('\r\n');
    // dot-escaping: a line that starts with a dot gets one more (RFC 5321 §4.5.2)
    const payload = data.split('\r\n').map((l) => (l.startsWith('.') ? `.${l}` : l)).join('\r\n') + '\r\n.\r\n';
    const b64 = (v: string): string => Buffer.from(v, 'utf8').toString('base64');

    const net = await import('node:net');
    const tls = await import('node:tls');
    type Sock = import('node:net').Socket | import('node:tls').TLSSocket;
    let sock: Sock;
    let buf = '';
    // Read one reply: continuation lines ("250-...") share the code of the last line ("250 ..."), which ends the reply.
    const readReply = (): Promise<string> =>
      new Promise<string>((resolve, reject) => {
        let reply = '';
        const onErr = (e: Error): void => reject(e);
        const poll = (): void => {
          for (;;) {
            const i = buf.indexOf('\r\n');
            if (i < 0) break;
            const l = buf.slice(0, i);
            buf = buf.slice(i + 2);
            reply += l + ' ';
            if (!/^\d{3}-/.test(l)) {
              sock.off('error', onErr);
              resolve(reply.trim());
              return;
            }
          }
          setImmediate(poll);
        };
        sock.once('error', onErr);
        poll();
      });
    const expect = async (want: number[], what: string): Promise<void> => {
      const r = await readReply();
      if (!want.includes(Number(r.slice(0, 3)))) throw new Error(`smtp ${what}: ${r.slice(0, 200)}`);
    };
    const cmd = async (c: string, want: number[], what: string): Promise<void> => {
      sock.write(c + '\r\n');
      await expect(want, what);
    };
    const onData = (d: Buffer): void => {
      buf += d.toString('utf8');
    };
    sock = await new Promise<Sock>((resolve, reject) => {
      const s: Sock = mode === 'tls' ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
      s.once('error', reject);
      s.on('data', onData);
      s.once(mode === 'tls' ? 'secureConnect' : 'connect', () => {
        s.off('error', reject);
        resolve(s);
      });
    });
    try {
      await expect([220], 'greeting');
      await cmd(`EHLO pmis-mailbox`, [250], 'ehlo');
      if (mode === 'starttls') {
        await cmd('STARTTLS', [220], 'starttls');
        // Wrap the live socket; the plain one stops feeding the buffer (its bytes are now TLS records).
        (sock as import('node:net').Socket).removeListener('data', onData);
        sock = await new Promise<Sock>((resolve, reject) => {
          const secure = tls.connect({ socket: sock as import('node:net').Socket, servername: host }, () => {
            secure.off('error', reject);
            resolve(secure);
          });
          secure.once('error', reject);
          secure.on('data', onData);
        });
        await cmd(`EHLO pmis-mailbox`, [250], 'ehlo after starttls');
      }
      await cmd('AUTH LOGIN', [334], 'auth');
      await cmd(b64(user), [334], 'auth user');
      await cmd(b64(pass), [235], 'auth password');
      await cmd(`MAIL FROM:<${from}>`, [250], 'mail from');
      await cmd(`RCPT TO:<${to}>`, [250, 251], 'rcpt to');
      await cmd('DATA', [354], 'data');
      sock.write(payload);
      await expect([250], 'send');
      await cmd('QUIT', [221], 'quit');
    } finally {
      sock.end();
    }
    return 'sent by smtp';
  }
}

export function mailProviderFor(acc: MailboxAccountShape, secret: string, smtpSecret: string | null = null): MailProvider {
  switch (acc.provider) {
    case 'graph':
      return new GraphProvider(acc, secret);
    case 'ews':
      return new EwsProvider(acc, secret);
    case 'imap':
      return new ImapProvider(acc, secret, smtpSecret);
    default:
      throw new Error(`unknown provider ${acc.provider}`);
  }
}
